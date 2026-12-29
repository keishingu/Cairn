// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import type { ProjectDto } from '@/app/api/projects/route'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageCalendar } from './projects-calendar'

vi.mock('@/components/app/mobile/header', () => ({
  MobileHeader: ({ title, right }: { title: string; right?: React.ReactNode }) => (
    <div>
      <div>{title}</div>
      {right}
    </div>
  ),
}))

vi.mock('../mobile/create-project-sheet', () => ({
  CreateProjectSheet: ({
    initialDraft,
    onCreated,
  }: {
    initialDraft: { startDate: string; endDate: string }
    onCreated: (project: ProjectDto) => void
  }) => {
    const queryClient = useQueryClient()
    const project: ProjectDto = {
      id: 'created-project',
      title: '新規予定',
      description: null,
      statusName: null,
      statusColor: null,
      startDate: initialDraft.startDate,
      endDate: initialDraft.endDate,
      memberCount: 0,
      memberNames: [],
      memberAvatarUrls: [],
      taskCount: 0,
      completedTaskCount: 0,
      isHosting: true,
      isJoined: true,
      archived: false,
      coverPhotoIdx: 0,
      coverPhotoUrl: null,
      location: null,
      placeId: null, tags: [],
    }

    return (
      <div data-testid="create-project-sheet">
        <div>{initialDraft.startDate} - {initialDraft.endDate}</div>
        <button
          type="button"
          onClick={() => {
            queryClient.setQueryData<ProjectDto[]>(['projects'], old => [project, ...(old ?? [])])
            onCreated(project)
          }}
        >
          作成完了
        </button>
      </div>
    )
  },
}))

const mockUseWorkspacePermissions = vi.fn(() => ({
  wsRole: 'owner',
  isHosting: true,
  isAdmin: true,
  isJoined: true,
  isGuest: false,
}))

const mockUseCurrentUser = vi.fn(() => ({ data: undefined as { calendarWeekStart?: string } | undefined, isError: false }))

vi.mock('@/hooks/use-current-user', () => ({
  useWorkspacePermissions: () => mockUseWorkspacePermissions(),
  useCurrentUser: () => mockUseCurrentUser(),
}))

vi.mock('@/lib/use-workspace-settings', () => ({
  useProjectLabel: () => '予定',
}))

vi.mock('@/lib/command-registry', () => ({
  useCommand: vi.fn(),
}))

const mockFetchWithAuth = vi.fn<(url: string) => Promise<Response>>()

vi.mock('@/lib/fetch-with-auth', () => ({
  fetchWithAuth: (url: string) => mockFetchWithAuth(url),
}))

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

function iso(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function weekdayInCurrentMonth(weekday: number): Date {
  const today = new Date()
  for (let day = 1; day <= 28; day++) {
    const d = new Date(today.getFullYear(), today.getMonth(), day)
    if (d.getDay() === weekday) return d
  }
  throw new Error(`weekday ${weekday} not found`)
}

function makeProject(overrides: Partial<ProjectDto> = {}): ProjectDto {
  return {
    id: 'project-1',
    title: '連続期間の山行',
    description: null,
    statusName: null,
    statusColor: '#2563EB',
    startDate: iso(new Date()),
    endDate: iso(new Date()),
    memberCount: 0,
    memberNames: [],
    memberAvatarUrls: [],
    taskCount: 0,
    completedTaskCount: 0,
    isHosting: true,
    isJoined: true,
    archived: false,
    coverPhotoIdx: 0,
    coverPhotoUrl: null,
    location: null,
    placeId: null, tags: [],
    ...overrides,
  }
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200 })
}

function mockCalendarApis(projects: ProjectDto[] = [], milestones: unknown[] = []) {
  mockFetchWithAuth.mockImplementation(async (url: string) => {
    if (url === '/api/projects') return jsonResponse(projects)
    if (url === '/api/projects/statuses') return jsonResponse([])
    if (url === '/api/calendar/google/status') return jsonResponse({ connected: false, configured: false })
    if (url === '/api/milestones') return jsonResponse(milestones)
    throw new Error(`Unexpected fetch: ${url}`)
  })
}

function renderPage(openPanel = vi.fn()) {
  const queryClient = makeQueryClient()
  const view = render(
    <QueryClientProvider client={queryClient}>
      <PageCalendar isMobile openPanel={openPanel} />
    </QueryClientProvider>,
  )
  return { queryClient, openPanel, ...view }
}

describe('PageCalendar (モバイル)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    // PC の月表示は行数をセルの高さから決めるため ResizeObserver を使う（jsdom には無い）
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    window.localStorage.clear()
    mockFetchWithAuth.mockReset()
    mockUseWorkspacePermissions.mockReset()
    mockUseWorkspacePermissions.mockReturnValue({
      wsRole: 'owner',
      isHosting: true,
      isAdmin: true,
      isJoined: true,
      isGuest: false,
    })
    mockUseCurrentUser.mockReset()
    mockUseCurrentUser.mockReturnValue({ data: undefined, isError: false })
    mockCalendarApis()
  })

  it('月表示で選択中の空き日をタップすると作成シートが開く', async () => {
    const user = userEvent.setup()
    const today = new Date()
    const todayLabel = `${today.getMonth() + 1}月${today.getDate()}日(${['日', '月', '火', '水', '木', '金', '土'][today.getDay()]})`
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    renderPage()

    await waitFor(() => {
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/projects')
    })

    await user.click(screen.getByRole('button', { name: todayLabel }))

    expect(await screen.findByTestId('create-project-sheet')).toHaveTextContent(`${todayIso} - ${todayIso}`)
  })

  it('月表示で選択中の予定あり日をタップしても作成シートを開ける', async () => {
    const user = userEvent.setup()
    const today = new Date()
    const todayLabel = `${today.getMonth() + 1}月${today.getDate()}日(${['日', '月', '火', '水', '木', '金', '土'][today.getDay()]})`
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

    mockCalendarApis([makeProject({ id: 'existing-project', title: '既存予定', statusColor: null, startDate: todayIso, endDate: todayIso })])

    renderPage()

    await waitFor(() => {
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/projects')
    })

    await user.click(screen.getByRole('button', { name: todayLabel }))

    expect(await screen.findByTestId('create-project-sheet')).toHaveTextContent(`${todayIso} - ${todayIso}`)
  })

  it('週表示の空状態からもその日の作成シートを開ける', async () => {
    const user = userEvent.setup()
    const today = new Date()
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    renderPage()

    await user.click(screen.getByRole('button', { name: '週' }))
    await user.click(await screen.findByRole('button', { name: 'この日に新規予定' }))

    expect(await screen.findByTestId('create-project-sheet')).toHaveTextContent(`${todayIso} - ${todayIso}`)
  })

  it('週表示で予定あり日でもその日の作成シートを開ける', async () => {
    const user = userEvent.setup()
    const today = new Date()
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

    mockCalendarApis([makeProject({ id: 'existing-project', title: '既存予定', statusColor: null, startDate: todayIso, endDate: todayIso })])

    renderPage()

    await waitFor(() => {
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/projects')
    })

    await user.click(screen.getByRole('button', { name: '週' }))
    await user.click(await screen.findByRole('button', { name: 'この日に新規予定' }))

    expect(await screen.findByTestId('create-project-sheet')).toHaveTextContent(`${todayIso} - ${todayIso}`)
  })

  describe('日付からのマイルストーン作成', () => {
    const permissions = (role: 'admin' | 'member' | 'viewer') => ({
      wsRole: role, isHosting: false, isAdmin: role === 'admin', isMember: role !== 'viewer', isJoined: true, isGuest: false,
    })
    const renderPc = async () => {
      mockCalendarApis([
        makeProject({ id: 'old', title: '過去の山行', startDate: '2020-01-01', endDate: '2020-01-02' }),
        makeProject({ id: 'now', title: '実施中の山行' }),
        makeProject({ id: 'arc', title: '終わった山行', archived: true, startDate: '2020-01-01', endDate: '2020-01-02' }),
      ])
      const get = mockFetchWithAuth.getMockImplementation()!
      mockFetchWithAuth.mockImplementation(async url => {
        if (url === '/api/workspaces/members?status=active') return jsonResponse([])
        if (url === '/api/projects/old/milestones') return jsonResponse({ id: 'm', projectId: 'old', title: '審査' })
        return get(url)
      })
      render(
        <QueryClientProvider client={makeQueryClient()}>
          <div className="app-root"><PageCalendar openPanel={vi.fn()} /></div>
        </QueryClientProvider>,
      )
      await screen.findAllByRole('button', { name: '実施中の山行' })
      const grid = screen.getByTestId('month-calendar').lastElementChild as HTMLElement
      vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 700, height: 600 } as DOMRect)
      fireEvent.mouseDown(grid, { button: 0, clientX: 350, clientY: 250 })
      fireEvent.mouseUp(grid, { clientX: 350, clientY: 250 })
    }

    it('管理者は入力を引き継いで切り替えられ、プロジェクトを選ぶまで作成できない', async () => {
      mockUseWorkspacePermissions.mockReturnValue(permissions('admin'))
      const user = userEvent.setup()
      await renderPc()

      await user.type(screen.getByLabelText(/プロジェクト名/), '審査')
      await user.click(screen.getByRole('button', { name: 'マイルストーン' }))
      const dialog = within(screen.getByRole('dialog', { name: 'マイルストーンを作成' }))
      expect(dialog.getByLabelText(/マイルストーン名/)).toHaveValue('審査')
      expect(dialog.getByLabelText('開始日')).not.toHaveValue('')
      expect(dialog.queryByText('終わった山行')).not.toBeInTheDocument()

      await user.click(dialog.getByRole('button', { name: '作成する' }))
      expect(dialog.getByRole('alert')).toHaveTextContent('マイルストーンを追加する予定を選択してください')
      expect(mockFetchWithAuth.mock.calls.some(([url]) => url.endsWith('/milestones') && url !== '/api/milestones')).toBe(false)

      await user.type(dialog.getByPlaceholderText('プロジェクトを検索…'), '過去{Enter}')
      expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
      await user.click(dialog.getByRole('button', { name: '作成する' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/projects/old/milestones')
      // 作成したものがカレンダーに出るよう、横断一覧を取り直す
      await waitFor(() => expect(mockFetchWithAuth.mock.calls.filter(([url]) => url === '/api/milestones')).toHaveLength(2))
    })

    it('開いた直後に別の欄へ入力し始めたら、名前欄への自動フォーカスで奪わない', async () => {
      mockUseWorkspacePermissions.mockReturnValue(permissions('member'))
      await renderPc()

      const search = screen.getByPlaceholderText('プロジェクトを検索…')
      search.focus()
      await new Promise(resolve => setTimeout(resolve, 120))
      expect(search).toHaveFocus()
    })

    it('メンバーはマイルストーンだけを作成でき、切り替えは出ない', async () => {
      mockUseWorkspacePermissions.mockReturnValue(permissions('member'))
      await renderPc()

      expect(screen.getByRole('dialog', { name: 'マイルストーンを作成' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'マイルストーン' })).not.toBeInTheDocument()
    })

    it('閲覧のみのロールでは作成フォームを開かない', async () => {
      mockUseWorkspacePermissions.mockReturnValue(permissions('viewer'))
      await renderPc()

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('作成権限のないゲストにはモバイル作成導線を出さない', async () => {
    const user = userEvent.setup()
    const today = new Date()
    const todayLabel = `${today.getMonth() + 1}月${today.getDate()}日(${['日', '月', '火', '水', '木', '金', '土'][today.getDay()]})`
    mockUseWorkspacePermissions.mockReturnValue({
      wsRole: 'guest',
      isHosting: false,
      isAdmin: false,
      isJoined: true,
      isGuest: true,
    })

    renderPage()

    await waitFor(() => {
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/projects')
    })

    await user.click(screen.getByRole('button', { name: todayLabel }))

    expect(screen.queryByTestId('create-project-sheet')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'この日に新規予定' })).not.toBeInTheDocument()
  })

  it('モバイル作成完了時に projects キャッシュへ二重追加しない', async () => {
    const user = userEvent.setup()
    const today = new Date()
    const todayLabel = `${today.getMonth() + 1}月${today.getDate()}日(${['日', '月', '火', '水', '木', '金', '土'][today.getDay()]})`
    const { queryClient } = renderPage()

    await waitFor(() => {
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/projects')
    })

    await user.click(screen.getByRole('button', { name: todayLabel }))
    await user.click(await screen.findByRole('button', { name: '作成完了' }))

    expect(queryClient.getQueryData<ProjectDto[]>(['projects'])).toEqual([
      expect.objectContaining({ id: 'created-project', title: '新規予定' }),
    ])
  })

  it('上スワイプで次の月、下スワイプで前の月に移る', async () => {
    renderPage()
    const today = new Date()
    const label = (offset: number) => {
      const d = new Date(today.getFullYear(), today.getMonth() + offset, 1)
      return `${d.getFullYear()}年${d.getMonth() + 1}月`
    }
    expect(await screen.findByText(label(0))).toBeInTheDocument()
    const grid = screen.getByTestId('month-calendar')

    fireEvent.touchStart(grid, { changedTouches: [{ clientX: 40, clientY: 220 }] })
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 40, clientY: 80 }] })
    expect(screen.getByText(label(1))).toBeInTheDocument()

    fireEvent.touchStart(grid, { changedTouches: [{ clientX: 40, clientY: 80 }] })
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 40, clientY: 220 }] })
    expect(screen.getByText(label(0))).toBeInTheDocument()
  })

  it('短い縦移動では月を変えない', async () => {
    renderPage()
    const today = new Date()
    const label = `${today.getFullYear()}年${today.getMonth() + 1}月`
    expect(await screen.findByText(label)).toBeInTheDocument()
    const grid = screen.getByTestId('month-calendar')

    fireEvent.touchStart(grid, { changedTouches: [{ clientX: 40, clientY: 120 }] })
    fireEvent.touchEnd(grid, { changedTouches: [{ clientX: 40, clientY: 100 }] })

    expect(screen.getByText(label)).toBeInTheDocument()
    const next = new Date(today.getFullYear(), today.getMonth() + 1, 1)
    expect(screen.queryByText(`${next.getFullYear()}年${next.getMonth() + 1}月`)).not.toBeInTheDocument()
  })

  it('週の始まりの取得に失敗したらキャッシュのまま黙らずエラーを出す', () => {
    mockUseCurrentUser.mockReturnValue({ data: undefined, isError: true })
    window.localStorage.setItem('cairn:calendar_week_start', 'monday')
    renderPage()

    expect(screen.getByRole('alert')).toHaveTextContent('週の始まりの設定を読み込めませんでした')
    expect(screen.getAllByTestId('weekday-label').map((node) => node.textContent)).toEqual([
      '月', '火', '水', '木', '金', '土', '日',
    ])
  })

  it('PCでも週の始まりの取得失敗を表示する', () => {
    mockUseCurrentUser.mockReturnValue({ data: undefined, isError: true })
    const queryClient = makeQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <PageCalendar openPanel={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('週の始まりの設定を読み込めませんでした')
  })

  it('月曜始まりでは曜日見出しが月曜から並ぶ', () => {
    window.localStorage.setItem('cairn:calendar_week_start', 'monday')
    renderPage()

    expect(screen.getAllByTestId('weekday-label').map((node) => node.textContent)).toEqual([
      '月', '火', '水', '木', '金', '土', '日',
    ])
  })

  it('PCの月表示ではホイールで次の月へ移る', async () => {
    const queryClient = makeQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <PageCalendar openPanel={vi.fn()} />
      </QueryClientProvider>,
    )
    const today = new Date()
    const current = `${today.getFullYear()}年${today.getMonth() + 1}月`
    const nextDate = new Date(today.getFullYear(), today.getMonth() + 1, 1)
    const next = `${nextDate.getFullYear()}年${nextDate.getMonth() + 1}月`
    expect(await screen.findByText(current)).toBeInTheDocument()

    await act(async () => {
      screen.getByTestId('month-calendar').dispatchEvent(
        new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }),
      )
    })

    expect(screen.getByText(next)).toBeInTheDocument()
  })

  describe('PCの月表示の「他 N 件」', () => {
    const renderOverflowingDay = async () => {
      // 1週行に2行だけ収まる高さにし、5件の日を「1件 + 他 4 件」にする
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue((28 + 4 + 24 * 2 - 2) * 6)
      const start = new Date(new Date().getFullYear(), new Date().getMonth(), 10)
      const end = new Date(start)
      end.setDate(start.getDate() + 20)
      mockCalendarApis([
        makeProject({ id: 'p1', title: '長期山行', startDate: iso(start), endDate: iso(end) }),
        ...['A', 'B', 'C'].map(name => makeProject({ id: name, title: `山行${name}`, startDate: iso(start), endDate: iso(start) })),
      ], [{
        id: 'm1', projectId: 'p1', projectTitle: '長期山行', title: '準備', completed: false,
        startDate: iso(start), endDate: iso(end), startTime: null, endTime: null,
      }])
      const openPanel = vi.fn()
      render(
        <QueryClientProvider client={makeQueryClient()}>
          <div className="app-root"><PageCalendar openPanel={openPanel} /></div>
        </QueryClientProvider>,
      )
      const more = await screen.findByRole('button', { name: /他 4 件/ })
      return { openPanel, more, start, end }
    }

    afterEach(() => { vi.restoreAllMocks() })

    it('クリックすると表示中の予定も含めてその日の全件が開き、選ぶと詳細を開いて閉じる', async () => {
      const user = userEvent.setup()
      const { openPanel, more, start, end } = await renderOverflowingDay()

      await user.click(more)
      const dialog = within(screen.getByRole('dialog'))
      for (const name of ['山行A', '山行B', '山行C']) expect(dialog.getByRole('button', { name })).toBeInTheDocument()
      const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`
      expect(dialog.getByTitle('長期山行')).toHaveTextContent(`${md(start)}–${md(end)}`)
      expect(dialog.getByTitle('長期山行 / 準備')).toHaveTextContent(`${md(start)}–${md(end)}`)

      await user.click(dialog.getByRole('button', { name: '山行C' }))
      expect(openPanel).toHaveBeenCalledWith(expect.objectContaining({ id: 'C' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('Esc で閉じると「他 N 件」へフォーカスが戻る', async () => {
      const user = userEvent.setup()
      const { more } = await renderOverflowingDay()

      await user.click(more)
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(more).toHaveFocus()
    })

    it('外側のクリックでは閉じるだけで新規作成を開かない', async () => {
      const user = userEvent.setup()
      const { more } = await renderOverflowingDay()

      await user.click(more)
      await user.click(screen.getByTestId('day-events-backdrop'))
      expect(screen.getAllByRole('button', { name: /他 4 件/ })).toHaveLength(1)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('週表示のホイールでは表示中の週を変えない', async () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    const user = userEvent.setup()
    const queryClient = makeQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <PageCalendar openPanel={vi.fn()} />
      </QueryClientProvider>,
    )
    await user.click(screen.getByRole('button', { name: '週' }))
    const label = screen.getByText(/–/)
    const before = label.textContent
    const event = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })
    await act(async () => {
      label.dispatchEvent(event)
    })
    expect(label).toHaveTextContent(before ?? '')
    expect(event.defaultPrevented).toBe(false)
  })

  it('月表示では同一週の連続日付を1本の矩形で表示する', async () => {
    const user = userEvent.setup()
    const monday = weekdayInCurrentMonth(1)
    const friday = new Date(monday)
    friday.setDate(monday.getDate() + 4)
    mockCalendarApis([makeProject({ startDate: iso(monday), endDate: iso(friday) })])
    const { openPanel } = renderPage()

    const bar = await screen.findByRole('button', { name: '連続期間の山行' })
    expect(screen.getAllByRole('button', { name: '連続期間の山行' })).toHaveLength(1)

    await user.click(bar)
    expect(openPanel).toHaveBeenCalledWith(expect.objectContaining({ id: 'project-1', title: '連続期間の山行' }))
  })

  it('月表示では週をまたぐ連続日付を週ごとに分割した矩形で表示する', async () => {
    const saturday = weekdayInCurrentMonth(6)
    const sunday = new Date(saturday)
    sunday.setDate(saturday.getDate() + 1)
    mockCalendarApis([makeProject({ startDate: iso(saturday), endDate: iso(sunday) })])
    renderPage()

    expect(await screen.findAllByRole('button', { name: '連続期間の山行' })).toHaveLength(2)
  })
})
