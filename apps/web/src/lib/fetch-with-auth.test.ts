// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './fetch-with-auth'

const { getSession, refreshSession } = vi.hoisted(() => ({ getSession: vi.fn(), refreshSession: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { getSession, refreshSession } }) }))

describe('fetchWithAuth の 401', () => {
  const active = { data: { session: { access_token: 'token' } } }
  const reload = vi.fn()
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://auth.example')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'key')
    vi.stubGlobal('location', { reload })
    vi.stubGlobal('fetch', fetchMock)
    reload.mockReset()
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 401 }))
    getSession.mockReset().mockResolvedValue(active)
    refreshSession.mockReset().mockResolvedValue({ error: null })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('失効したセッションなら読み込み直す。同時に届いた 401 でも確認は1回だけ', async () => {
    refreshSession.mockImplementation(async () => {
      getSession.mockResolvedValue({ data: { session: null } })
      return { error: { code: 'refresh_token_not_found' } }
    })
    const responses = await Promise.all([fetchWithAuth('/api/a'), fetchWithAuth('/api/b')])
    await settle()
    expect(responses.map((response) => response.status)).toEqual([401, 401])
    expect(refreshSession).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('セッションが有効なら、ほかの理由の 401 で読み込み直さない', async () => {
    await fetchWithAuth('/api/a')
    await settle()
    expect(reload).not.toHaveBeenCalled()
  })

  it('通信の失敗で更新できないときは、ログアウト扱いにしない', async () => {
    refreshSession.mockResolvedValue({ error: { name: 'AuthRetryableFetchError' } })
    await fetchWithAuth('/api/a')
    await settle()
    expect(reload).not.toHaveBeenCalled()
  })

  it('ログインしていなければ確認しない', async () => {
    getSession.mockResolvedValue({ data: { session: null } })
    await fetchWithAuth('/api/a')
    await settle()
    expect(refreshSession).not.toHaveBeenCalled()
  })
})
