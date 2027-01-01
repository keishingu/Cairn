import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '@supabase/supabase-js'

const { mockGetSession, mockGetSelectedWorkspace, mockIsDeviceOffline, mockRefreshSession } = vi.hoisted(() => ({
  mockRefreshSession: vi.fn(),
  mockGetSession: vi.fn(),
  mockGetSelectedWorkspace: vi.fn(),
  mockIsDeviceOffline: vi.fn(),
}))

vi.mock('./supabase', () => ({
  supabase: { auth: { getSession: mockGetSession, refreshSession: mockRefreshSession } },
}))

vi.mock('./env', () => ({ API_BASE_URL: 'https://api.example.com' }))

vi.mock('./workspace-selection', () => ({
  getSelectedWorkspaceId: mockGetSelectedWorkspace,
}))

vi.mock('./device-offline', () => ({ isDeviceOffline: mockIsDeviceOffline }))

describe('apiFetch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetSelectedWorkspace.mockResolvedValue(null)
    mockIsDeviceOffline.mockResolvedValue(false)
  })

  it('明示的に圏外なら getSession を呼ばず fetch と同じ形で失敗する', async () => {
    mockIsDeviceOffline.mockResolvedValue(true)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await import('./api-fetch')

    await expect(apiFetch('/api/channels')).rejects.toBeInstanceOf(TypeError)

    expect(mockGetSession).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('圏外でなければ getSession のセッションで送る', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'token', user: { id: 'user-1' } } },
    })
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await import('./api-fetch')

    await apiFetch('/api/channels')

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Headers).get('Authorization')).toBe('Bearer token')
  })

  it('401 ならセッションの更新を試し、失効していれば SDK にログアウトさせる。同時の 401 でも1回だけ', async () => {
    const session = { access_token: 'token', user: { id: 'user-1' } } as Session
    mockGetSession.mockResolvedValue({ data: { session } })
    mockRefreshSession.mockResolvedValue({ data: { session: null }, error: null })
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(null, { status: 401 })))
    const { apiFetch } = await import('./api-fetch')

    await Promise.all([apiFetch('/api/a'), apiFetch('/api/b')])
    expect(mockRefreshSession).toHaveBeenCalledOnce()

    // 送信キューはセッションを渡すが、自分では更新しない
    await new Promise((resolve) => setTimeout(resolve, 0))
    await apiFetch('/api/c', undefined, session)
    expect(mockRefreshSession).toHaveBeenCalledTimes(2)
  })

  it('401 の確認と、呼び出し元の更新（WebView の引き継ぎ）を1回にまとめ、同じ結果を返す', async () => {
    const session = { access_token: 'token', user: { id: 'user-1' } } as Session
    const refreshed = { data: { session }, error: null }
    mockRefreshSession.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(refreshed), 0)))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 401 })))
    const { apiFetch, refreshSessionOnce } = await import('./api-fetch')

    await apiFetch('/api/auth/webview-handoff', { method: 'POST' }, session)
    await expect(refreshSessionOnce()).resolves.toBe(refreshed)
    expect(mockRefreshSession).toHaveBeenCalledOnce()
  })

  it('選択先が変わっていても明示された送信元ワークスペースを使う', async () => {
    mockGetSelectedWorkspace.mockResolvedValue('workspace-b')
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await import('./api-fetch')
    await apiFetch('/api/channels/a/messages', {
      method: 'POST', headers: { 'X-Cairn-Workspace-Id': 'workspace-a' },
    }, { access_token: 'token', user: { id: 'user-1' } } as Session)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Headers).get('X-Cairn-Workspace-Id')).toBe('workspace-a')
    expect(mockGetSelectedWorkspace).not.toHaveBeenCalled()
  })

  it('認証直後に渡されたセッションのBearerトークンを使う', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await import('./api-fetch')

    await apiFetch('/api/auth/setup', { method: 'POST', body: '{}' }, {
      access_token: 'fresh-access-token',
      user: { id: 'user-1' },
    } as Session)

    expect(mockGetSession).not.toHaveBeenCalled()
    expect(mockGetSelectedWorkspace).toHaveBeenCalledWith('user-1')
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.headers).toBeInstanceOf(Headers)
    expect((init.headers as Headers).get('Authorization')).toBe('Bearer fresh-access-token')
  })
})

describe('apiActionError', () => {
  it('通信失敗時は未処理の拒否を残さず既定メッセージを返す', async () => {
    const { apiActionError } = await import('./api-fetch')

    await expect(
      apiActionError(Promise.reject(new Error('offline')), '操作に失敗しました'),
    ).resolves.toBe('操作に失敗しました')
  })
})
