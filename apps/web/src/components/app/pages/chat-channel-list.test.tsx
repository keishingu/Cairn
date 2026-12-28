import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { translate } from '@cairn/shared'
import { ChannelList, formatChannelPeriod, orderedVisibleChannelIds } from './chat-channel-list'
import type { ProjectChannelDto } from '@/app/api/projects/channels/route'
import type { WorkspaceChannelDto } from '@/app/api/workspaces/channels/route'

const projectChannel = (overrides: Partial<ProjectChannelDto>): ProjectChannelDto => ({
  channelId: 'project-channel-1',
  channelName: 'general',
  projectId: 'project-1',
  projectTitle: 'プロジェクトA',
  startDate: null,
  endDate: null,
  startTime: null,
  endTime: null,
  archived: false,
  unreadCount: 0,
  unreadMentionCount: 0,
  lastMessageAt: null,
  milestoneId: null,
  milestoneCompleted: null,
  ...overrides,
})

const workspaceChannel = (overrides: Partial<WorkspaceChannelDto>): WorkspaceChannelDto => ({
  id: 'workspace-channel-1',
  name: '雑談',
  parentChannelId: null,
  isPrivate: false,
  archived: false,
  memberCount: 0,
  memberNames: [],
  memberAvatarUrls: [],
  unreadCount: 0,
  unreadMentionCount: 0,
  lastMessageAt: null,
  ...overrides,
})

const periodT = (message: string, values?: Record<string, string | number>) => translate('ja', message, values)

describe('formatChannelPeriod', () => {
  it('開始日と終了日が同じなら開いた期間に見せない', () => {
    expect(formatChannelPeriod('2026-07-14', '2026-07-14', undefined, undefined, periodT)).toBe('7/14')
  })

  it('単日でも終了時刻があれば時刻範囲を表示する', () => {
    expect(formatChannelPeriod('2026-07-14', '2026-07-14', '10:00', '12:00', periodT)).toBe('7/14 10:00〜12:00')
  })
})

describe('ChannelList', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 }))

  it('DM候補が多い場合も画面内に収まり、フォーカス・Escape・末尾選択ができる', async () => {
    const user = userEvent.setup()
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 160 })
    const onStartDm = vi.fn()
    const members = Array.from({ length: 40 }, (_, index) => ({
      userId: `user-${index + 1}`,
      displayName: `メンバー${index + 1}`,
      email: null,
      avatarUrl: null,
      role: 'member' as const,
      membershipStatus: 'active' as const,
      status: 'online' as const,
      profileAttributes: [],
      joinedAt: '2026-01-01T00:00:00.000Z',
      projectCount: 0,
    }))

    render(
      <div className="app-root"><ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[]}
        dms={[]}
        members={members}
        onStartDm={onStartDm}
      /></div>,
    )

    const trigger = screen.getByRole('button', { name: 'ダイレクトメッセージを開始' })
    await user.click(trigger)

    const firstMember = screen.getByText('メンバー1').closest('button')!
    await waitFor(() => expect(document.activeElement).toBe(firstMember))
    const lastMember = screen.getByRole('button', { name: /メンバー40/ })
    const menu = lastMember.parentElement
    expect(menu).toHaveStyle({ position: 'fixed', overflowY: 'auto', maxHeight: '480px' })
    expect(menu?.parentElement).toHaveClass('app-root')
    expect(Number.parseFloat(menu!.style.left) + Number.parseFloat(menu!.style.width)).toBeLessThanOrEqual(160)
    fireEvent.mouseDown(lastMember)
    await user.click(lastMember)

    expect(onStartDm).toHaveBeenCalledWith('user-40')
    expect(screen.queryByRole('button', { name: /メンバー40/ })).toBeNull()

    await user.click(trigger)
    const reopenedFirstMember = screen.getByText('メンバー1').closest('button')!
    await waitFor(() => expect(document.activeElement).toBe(reopenedFirstMember))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('候補が未取得の間はメニューにフォーカスし、到着後にTabで出てもEscapeで閉じる', async () => {
    const user = userEvent.setup()
    const makeMember = (userId: string, displayName: string) => ({
      userId,
      displayName,
      email: null,
      avatarUrl: null,
      role: 'member' as const,
      membershipStatus: 'active' as const,
      status: 'online' as const,
      profileAttributes: [],
      joinedAt: '2026-01-01T00:00:00.000Z',
      projectCount: 0,
    })
    const props = {
      channelId: null,
      onSelectChannel: vi.fn(),
      projectChannels: [],
      workspaceChannels: [],
      dms: [],
      onStartDm: vi.fn(),
    }
    const { rerender } = render(
      <div className="app-root">
        <ChannelList {...props} members={[]} />
        <button>外部操作</button>
      </div>,
    )

    const trigger = screen.getByRole('button', { name: 'ダイレクトメッセージを開始' })
    await user.click(trigger)
    const menu = document.querySelector('.app-root > .app[style*="position: fixed"]')!
    await waitFor(() => expect(document.activeElement).toBe(menu))

    rerender(
      <div className="app-root">
        <ChannelList {...props} members={[makeMember('user-1', 'メンバーA')]} />
        <button>外部操作</button>
      </div>,
    )
    const firstChoice = screen.getByText('メンバーA').closest('button')!
    await waitFor(() => expect(document.activeElement).toBe(firstChoice))
    await user.tab()
    const focusAfterTab = document.activeElement
    expect(menu.contains(focusAfterTab)).toBe(false)

    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
    expect(document.activeElement).toBe(focusAfterTab)
  })

  it('プロジェクト見出しの追加ボタンから作成を開始する', () => {
    const onAddProject = vi.fn()
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[]}
        dms={[]}
        members={[]}
        onAddProject={onAddProject}
        onAddChannel={vi.fn()}
        onStartDm={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'プロジェクトを追加' }))

    expect(onAddProject).toHaveBeenCalledOnce()
  })

  it('チャンネル見出しの追加ボタンから作成を開始する', () => {
    const onAddChannel = vi.fn()
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[]}
        dms={[]}
        members={[]}
        onAddChannel={onAddChannel}
        onStartDm={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'チャンネルを追加' }))

    expect(onAddChannel).toHaveBeenCalledOnce()
  })

  it('作成ハンドラーを受け取らない場合はプロジェクト・チャンネルの追加ボタンを表示しない', () => {
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
      />,
    )

    expect(screen.queryByRole('button', { name: 'プロジェクトを追加' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'チャンネルを追加' })).toBeNull()
  })

  it('未読があるチャンネル名を明確な太字で表示する', () => {
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[
          workspaceChannel({ name: '既読チャンネル' }),
          workspaceChannel({ id: 'unread-channel', name: '未読チャンネル', unreadCount: 1 }),
        ]}
        dms={[]}
        members={[]}
        onAddChannel={vi.fn()}
        onStartDm={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: /既読チャンネル/ })).toHaveStyle({ fontWeight: 400 })
    expect(screen.getByRole('button', { name: /未読チャンネル/ })).toHaveStyle({ fontWeight: 600, color: 'var(--text)' })
  })

  it('件数バッジはメンションとDMだけに付け、メンションのない新着は太字だけにする', () => {
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[
          workspaceChannel({ id: 'plain', name: '新着だけ', unreadCount: 4 }),
          workspaceChannel({ id: 'mentioned', name: 'メンションあり', unreadCount: 6, unreadMentionCount: 2 }),
        ]}
        dms={[]}
        members={[]}
        onAddChannel={vi.fn()}
        onStartDm={vi.fn()}
      />,
    )

    const plain = screen.getByRole('button', { name: /新着だけ/ })
    expect(plain).toHaveStyle({ fontWeight: 600 })
    expect(plain).not.toHaveTextContent('4')
    expect(screen.getByRole('button', { name: /メンションあり/ })).toHaveTextContent('2')
    expect(screen.getByRole('button', { name: /メンションあり/ })).not.toHaveTextContent('6')
  })

  it('プロジェクトの下の「完了済み」の行から完了済みマイルストーンを個別に開閉する', () => {
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[
          projectChannel({}),
          projectChannel({ channelId: 'completed-a', channelName: '完了A', milestoneId: 'milestone-a', milestoneCompleted: true }),
          projectChannel({ channelId: 'project-channel-2', projectId: 'project-2', projectTitle: 'プロジェクトB' }),
          projectChannel({ channelId: 'completed-b', channelName: '完了B', projectId: 'project-2', projectTitle: 'プロジェクトB', milestoneId: 'milestone-b', milestoneCompleted: true }),
        ]}
        workspaceChannels={[]}
        dms={[]}
        members={[]}
        onAddChannel={vi.fn()}
        onStartDm={vi.fn()}
      />,
    )

    expect(screen.queryByText('完了A')).not.toBeInTheDocument()
    expect(screen.queryByText('完了B')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'プロジェクトAの完了済みマイルストーン 1' }))

    expect(screen.getByText('完了A')).toBeInTheDocument()
    expect(screen.queryByText('完了B')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'プロジェクトAの完了済みマイルストーン 1' })).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'プロジェクトBの完了済みマイルストーン 1' }))

    expect(screen.getByText('完了A')).toBeInTheDocument()
    expect(screen.getByText('完了B')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'プロジェクトAの完了済みマイルストーン 1' }))

    expect(screen.queryByText('完了A')).not.toBeInTheDocument()
    expect(screen.getByText('完了B')).toBeInTheDocument()
  })

  it('完了済みマイルストーンのメンション件数を、畳んでいる間だけ「完了済み」の行に合計して出す', () => {
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[
          projectChannel({}),
          projectChannel({ channelId: 'completed-a', channelName: '完了A', milestoneId: 'milestone-a', milestoneCompleted: true, unreadCount: 5, unreadMentionCount: 2 }),
          projectChannel({ channelId: 'completed-b', channelName: '完了B', milestoneId: 'milestone-b', milestoneCompleted: true, unreadCount: 1, unreadMentionCount: 1 }),
        ]}
        workspaceChannels={[]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
      />,
    )

    const row = screen.getByRole('button', { name: 'プロジェクトAの完了済みマイルストーン 2 未読3件' })
    expect(row).toHaveTextContent('完了済み23')
    fireEvent.click(row)
    expect(row).toHaveAccessibleName('プロジェクトAの完了済みマイルストーン 2')
    expect(row).toHaveTextContent(/^完了済み2$/)
    expect(screen.getByRole('button', { name: /完了A/ })).toHaveTextContent('2')
  })

  it('プロジェクトメニューから対象プロジェクトのマイルストーン作成を開始する', () => {
    const onCreateMilestone = vi.fn()
    render(
      <div className="app app-root">
        <ChannelList
          channelId={null}
          onSelectChannel={vi.fn()}
          projectChannels={[projectChannel({})]}
          workspaceChannels={[]}
          dms={[]}
          members={[]}
          onAddChannel={vi.fn()}
          onStartDm={vi.fn()}
          onCreateMilestone={onCreateMilestone}
        />
      </div>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'プロジェクトAのメニュー' }))
    const menu = screen.getByRole('menu', { name: 'プロジェクトAの操作' })

    expect(menu.parentElement).toHaveClass('app-root')
    expect(menu.style.background).toBe('var(--card)')
    expect(menu.style.boxShadow).toBe('var(--shadow-pop)')

    fireEvent.click(screen.getByRole('menuitem', { name: 'マイルストーンを作成' }))

    expect(onCreateMilestone).toHaveBeenCalledWith({ id: 'project-1', title: 'プロジェクトA' })
  })

  it('マイルストーンの状態に応じた編集・完了メニューを表示する', () => {
    const onEditMilestone = vi.fn()
    const onSetMilestoneCompleted = vi.fn()
    const activeMilestone = projectChannel({
      channelId: 'active-channel',
      channelName: '進行中',
      milestoneId: 'active-milestone',
      milestoneCompleted: false,
    })
    const completedMilestone = projectChannel({
      channelId: 'completed-channel',
      channelName: '完了済み',
      milestoneId: 'completed-milestone',
      milestoneCompleted: true,
    })

    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[projectChannel({}), activeMilestone, completedMilestone]}
        workspaceChannels={[]}
        dms={[]}
        members={[]}
        onAddChannel={vi.fn()}
        onStartDm={vi.fn()}
        onEditMilestone={onEditMilestone}
        onSetMilestoneCompleted={onSetMilestoneCompleted}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '進行中のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '編集' }))
    expect(onEditMilestone).toHaveBeenCalledWith(activeMilestone)

    fireEvent.click(screen.getByRole('button', { name: '進行中のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '完了にする' }))
    expect(onSetMilestoneCompleted).toHaveBeenCalledWith(activeMilestone, true)

    fireEvent.click(screen.getByRole('button', { name: 'プロジェクトAの完了済みマイルストーン 1' }))
    fireEvent.click(screen.getByRole('button', { name: '完了済みのメニュー' }))

    expect(screen.queryByRole('menuitem', { name: '編集' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: '未完了にする' }))
    expect(onSetMilestoneCompleted).toHaveBeenCalledWith(completedMilestone, false)
  })

  it('行アクションはPCでホバー表示対象にし、モバイルでは常時表示にする', () => {
    const props = {
      channelId: null,
      onSelectChannel: vi.fn(),
      projectChannels: [projectChannel({})],
      workspaceChannels: [],
      dms: [],
      members: [],
      onAddChannel: vi.fn(),
      onStartDm: vi.fn(),
      onCreateMilestone: vi.fn(),
    }
    const { unmount } = render(<ChannelList {...props} />)

    const desktopAction = screen.getByRole('button', { name: 'プロジェクトAのメニュー' }).closest('.chat-sidebar-item-action')
    expect(desktopAction).toBeInTheDocument()
    expect(desktopAction).not.toHaveAttribute('data-always-visible')
    // ホバー中だけ「…」の場所を空ける（モバイルは常に空けておく）
    expect(desktopAction?.closest('.chat-sidebar-item')).toHaveAttribute('data-reveal-action')

    unmount()
    render(<ChannelList {...props} isMobile />)

    const mobileAction = screen.getByRole('button', { name: 'プロジェクトAのメニュー' }).closest('.chat-sidebar-item-action')
    expect(mobileAction).toHaveAttribute('data-always-visible', 'true')
    expect(mobileAction?.closest('.chat-sidebar-item')).not.toHaveAttribute('data-reveal-action')
    expect(mobileAction).toHaveStyle({ right: '8px' })
  })

  it('モバイル一覧では行末の > を出さず … を右端寄せにする', () => {
    const { container } = render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[projectChannel({})]}
        workspaceChannels={[workspaceChannel({})]}
        dms={[]}
        members={[]}
        onAddChannel={vi.fn()}
        onStartDm={vi.fn()}
        onCreateMilestone={vi.fn()}
        isMobile
      />,
    )

    // chevRight は SVG path の data 属性ではなく aria もないので、行ボタン内に右矢印用の svg が無いことを確認
    const rowButtons = screen.getAllByRole('button').filter(btn =>
      /プロジェクトA|雑談/.test(btn.textContent ?? ''),
    )
    expect(rowButtons.length).toBeGreaterThanOrEqual(2)
    for (const button of rowButtons) {
      const svgs = button.querySelectorAll('svg')
      // 先頭アイコン（# 等）以外の行内装飾として chevron を持たない
      expect(svgs.length).toBeLessThanOrEqual(1)
    }

    const action = screen.getByRole('button', { name: 'プロジェクトAのメニュー' }).closest('.chat-sidebar-item-action')
    expect(action).toHaveStyle({ right: '8px' })
    expect(container.querySelectorAll('.chat-sidebar-item-action').length).toBeGreaterThanOrEqual(1)
  })

  it('チャンネルの直下にスレッドを表示し、メニューから作成を開始する', () => {
    const onCreateThread = vi.fn()
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[
          workspaceChannel({}),
          workspaceChannel({ id: 'thread-1', name: 'リリース準備', parentChannelId: 'workspace-channel-1' }),
        ]}
        dms={[]}
        members={[]}
        onAddChannel={vi.fn()}
        onStartDm={vi.fn()}
        onCreateThread={onCreateThread}
      />,
    )

    expect(screen.getByText('リリース準備')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '雑談のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'スレッドを作成' }))

    expect(onCreateThread).toHaveBeenCalledWith({ id: 'workspace-channel-1', name: '雑談' })
  })

  it('メンバーはスレッドだけ名称変更と削除ができる', () => {
    const onRenameWorkspaceChannel = vi.fn()
    const onDeleteWorkspaceChannel = vi.fn()
    const thread = workspaceChannel({ id: 'thread-1', name: 'リリース準備', parentChannelId: 'workspace-channel-1' })
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[workspaceChannel({}), thread]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
        onCreateThread={vi.fn()}
        onRenameWorkspaceChannel={onRenameWorkspaceChannel}
        onDeleteWorkspaceChannel={onDeleteWorkspaceChannel}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '雑談のメニュー' }))
    expect(screen.getByRole('menuitem', { name: 'スレッドを作成' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: '名前を変更' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '雑談のメニュー' }))

    fireEvent.click(screen.getByRole('button', { name: 'リリース準備のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '名前を変更' }))
    expect(onRenameWorkspaceChannel).toHaveBeenCalledWith(thread)

    fireEvent.click(screen.getByRole('button', { name: 'リリース準備のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '削除' }))
    expect(onDeleteWorkspaceChannel).toHaveBeenCalledWith(thread)
  })

  it('管理者はチャンネルの名称変更と削除もできる', () => {
    const onRenameWorkspaceChannel = vi.fn()
    const onDeleteWorkspaceChannel = vi.fn()
    const channel = workspaceChannel({})
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[channel]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
        onRenameWorkspaceChannel={onRenameWorkspaceChannel}
        onDeleteWorkspaceChannel={onDeleteWorkspaceChannel}
        canManageWorkspaceChannel
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '雑談のメニュー' }))
    expect(screen.getByRole('menuitem', { name: '名前を変更' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'スレッドを作成' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: '削除' }))
    expect(onDeleteWorkspaceChannel).toHaveBeenCalledWith(channel)
  })
  it('スレッドをメニューからアーカイブし、アーカイブ済みスレッドは親チャンネルの下の行で開閉する', () => {
    const onSetWorkspaceChannelArchived = vi.fn()
    const active = workspaceChannel({ id: 'thread-1', name: 'リリース準備', parentChannelId: 'workspace-channel-1' })
    const archived = workspaceChannel({ id: 'thread-2', name: '旧企画', parentChannelId: 'workspace-channel-1', archived: true })
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[workspaceChannel({}), active, archived]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
        onSetWorkspaceChannelArchived={onSetWorkspaceChannelArchived}
      />,
    )

    expect(screen.queryByText('旧企画')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '雑談のアーカイブ済みスレッド 1' })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'リリース準備のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'アーカイブ' }))
    expect(onSetWorkspaceChannelArchived).toHaveBeenCalledWith(active, true)

    fireEvent.click(screen.getByRole('button', { name: '雑談のアーカイブ済みスレッド 1' }))
    expect(screen.getByText('旧企画')).toBeInTheDocument()
    expect(localStorage.getItem('cairn:chat_archived_threads_collapsed_workspace-channel-1')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '旧企画のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'アーカイブを解除する' }))
    expect(onSetWorkspaceChannelArchived).toHaveBeenCalledWith(archived, false)

    fireEvent.click(screen.getByRole('button', { name: '雑談のアーカイブ済みスレッド 1' }))
    expect(screen.queryByText('旧企画')).not.toBeInTheDocument()
  })

  it('開いているスレッドがアーカイブ済みなら親チャンネルの下で展開する', () => {
    render(
      <ChannelList
        channelId="thread-2"
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[
          workspaceChannel({}),
          workspaceChannel({ id: 'thread-2', name: '旧企画', parentChannelId: 'workspace-channel-1', archived: true }),
        ]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
      />,
    )

    expect(screen.getByText('旧企画')).toBeInTheDocument()
  })

  it('管理者はチャンネルをアーカイブでき、アーカイブ済みチャンネルは配下スレッドを出さずアーカイブ欄から解除できる', () => {
    const onSetWorkspaceChannelArchived = vi.fn()
    const channel = workspaceChannel({})
    const archivedChannel = workspaceChannel({ id: 'workspace-channel-2', name: '旧部署', archived: true })
    const orphanThread = workspaceChannel({ id: 'thread-9', name: '旧部署の話', parentChannelId: 'workspace-channel-2' })
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[channel, archivedChannel, orphanThread]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
        onSetWorkspaceChannelArchived={onSetWorkspaceChannelArchived}
        canManageWorkspaceChannel
      />,
    )

    expect(screen.queryByText('旧部署')).not.toBeInTheDocument()
    expect(screen.queryByText('旧部署の話')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '雑談のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'アーカイブ' }))
    expect(onSetWorkspaceChannelArchived).toHaveBeenCalledWith(channel, true)

    fireEvent.click(screen.getByRole('button', { name: /アーカイブ済みチャンネル/ }))
    expect(screen.getByText('旧部署')).toBeInTheDocument()
    expect(screen.queryByText('旧部署の話')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '旧部署のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'アーカイブを解除する' }))
    expect(onSetWorkspaceChannelArchived).toHaveBeenCalledWith(archivedChannel, false)
  })

  it('管理者以外にはチャンネルのアーカイブ操作を出さない', () => {
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[workspaceChannel({})]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
        onSetWorkspaceChannelArchived={vi.fn()}
      />,
    )

    expect(screen.queryByRole('button', { name: '雑談のメニュー' })).not.toBeInTheDocument()
  })

  it('開いているチャンネルがアーカイブ済みならアーカイブ済みチャンネル欄を展開する', () => {
    render(
      <ChannelList
        channelId="workspace-channel-2"
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[workspaceChannel({ id: 'workspace-channel-2', name: '旧部署', archived: true })]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
      />,
    )

    expect(screen.getByText('旧部署')).toBeInTheDocument()
  })

  it('セクションはプロジェクト・アーカイブ済みプロジェクト・チャンネル・アーカイブ済みチャンネルの順に並ぶ', () => {
    render(
      <ChannelList
        channelId="workspace-channel-2"
        onSelectChannel={vi.fn()}
        projectChannels={[
          projectChannel({}),
          projectChannel({ channelId: 'project-channel-2', projectId: 'project-2', projectTitle: '旧プロジェクト', archived: true }),
        ]}
        workspaceChannels={[workspaceChannel({}), workspaceChannel({ id: 'workspace-channel-2', name: '旧部署', archived: true })]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
      />,
    )

    const text = document.body.textContent ?? ''
    const order = ['プロジェクトA', 'アーカイブ済みプロジェクト', '雑談', 'アーカイブ済みチャンネル', 'アプリ']
      .map(label => text.indexOf(label))
    expect(order.every(index => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })
})

describe('ChannelList の並び替えとピン留め', () => {
  const projects = [
    projectChannel({ channelId: 'a', projectId: 'project-a', projectTitle: '夏山合宿', startDate: '2026-07-20', lastMessageAt: '2026-11-01T00:00:00.000Z' }),
    projectChannel({ channelId: 'b', projectId: 'project-b', projectTitle: '春山合宿', startDate: '2026-05-18', lastMessageAt: null }),
    // マイルストーンだけが最近動いているプロジェクトも「更新順」で上に来る
    projectChannel({ channelId: 'b-ms', projectId: 'project-b', projectTitle: '春山合宿', channelName: '下見', milestoneId: 'ms-b', milestoneCompleted: false, lastMessageAt: '2026-11-05T00:00:00.000Z' }),
    projectChannel({ channelId: 'c', projectId: 'project-c', projectTitle: '雪山訓練', startDate: null, lastMessageAt: '2026-11-03T00:00:00.000Z' }),
  ]
  const projectOrder = () => screen.getAllByRole('button', { name: /合宿|訓練/ })
    .map(button => button.textContent ?? '')
    .filter(text => !text.includes('下見'))
    .map(text => ['夏山合宿', '春山合宿', '雪山訓練'].find(title => text.includes(title)))
  const renderList = (props: Partial<React.ComponentProps<typeof ChannelList>>) => render(
    <ChannelList
      channelId={null}
      onSelectChannel={vi.fn()}
      projectChannels={projects}
      workspaceChannels={[]}
      dms={[]}
      members={[]}
      onStartDm={vi.fn()}
      {...props}
    />,
  )

  it('更新順は配下のマイルストーンの投稿も含めて新しい順に並べる', () => {
    renderList({ sorts: { projects: 'updated', channels: 'created', dms: 'name' } })
    expect(projectOrder()).toEqual(['春山合宿', '雪山訓練', '夏山合宿'])
  })

  it('実施日順は開始日の古い順で、日付のないプロジェクトは末尾', () => {
    renderList({ sorts: { projects: 'startDate', channels: 'created', dms: 'name' } })
    expect(projectOrder()).toEqual(['春山合宿', '夏山合宿', '雪山訓練'])
  })

  it('ピン留めしたプロジェクトは並び順に関係なく先頭に置き、ピン留め中の印を出す', () => {
    renderList({ sorts: { projects: 'startDate', channels: 'created', dms: 'name' }, pinnedProjectIds: new Set(['project-c']) })
    expect(projectOrder()).toEqual(['雪山訓練', '春山合宿', '夏山合宿'])
    expect(screen.getByRole('img', { name: 'ピン留め中' })).toBeInTheDocument()
  })

  it('プロジェクトのメニューからピン留め・解除できる', () => {
    const onTogglePinProject = vi.fn()
    renderList({ pinnedProjectIds: new Set(['project-a']), onTogglePinProject })

    fireEvent.click(screen.getByRole('button', { name: '雪山訓練のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'ピン留め' }))
    expect(onTogglePinProject).toHaveBeenLastCalledWith('project-c', true)

    fireEvent.click(screen.getByRole('button', { name: '夏山合宿のメニュー' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'ピン留めを解除' }))
    expect(onTogglePinProject).toHaveBeenLastCalledWith('project-a', false)
  })
})

describe('ChannelList の見出しの並び替えボタン', () => {
  it('セクションごとに選べる並び順だけを出し、選ぶとそのセクションの変更を通知する', () => {
    const onChangeSort = vi.fn()
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[]}
        workspaceChannels={[]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
        onChangeSort={onChangeSort}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'チャンネルの並び替え' }))
    expect(screen.getAllByRole('menuitemradio').map(item => item.textContent)).toEqual(['作成順', '更新順', '名前順'])
    fireEvent.click(screen.getByRole('menuitemradio', { name: '更新順' }))
    expect(onChangeSort).toHaveBeenCalledWith('channels', 'updated')

    fireEvent.click(screen.getByRole('button', { name: 'プロジェクトの並び替え' }))
    expect(screen.getAllByRole('menuitemradio').map(item => item.textContent)).toEqual(['作成順', '更新順', '実施日順', '名前順'])
  })
})

describe('ChannelList のピン留め取得エラー', () => {
  it('ピン留めを読み込めなかったときはプロジェクト欄にエラーを出す', () => {
    render(
      <ChannelList
        channelId={null}
        onSelectChannel={vi.fn()}
        projectChannels={[projectChannel({})]}
        workspaceChannels={[]}
        dms={[]}
        members={[]}
        onStartDm={vi.fn()}
        pinnedProjectsError="ピン留めしたプロジェクトを読み込めませんでした（500）"
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('ピン留めしたプロジェクトを読み込めませんでした（500）')
  })
})

describe('orderedVisibleChannelIds', () => {
  it('⌥↑↓ の順送りは画面と同じく、ピン留め・並び順を反映し、マイルストーン・スレッドを親の直後に並べる', () => {
    const ids = orderedVisibleChannelIds({
      projectChannels: [
        projectChannel({ channelId: 'a', projectId: 'project-a', projectTitle: 'A', startDate: '2026-07-01' }),
        projectChannel({ channelId: 'b', projectId: 'project-b', projectTitle: 'B', startDate: '2026-05-01' }),
        projectChannel({ channelId: 'b-ms', projectId: 'project-b', projectTitle: 'B', milestoneId: 'ms', milestoneCompleted: false }),
        projectChannel({ channelId: 'c', projectId: 'project-c', projectTitle: 'C', startDate: null }),
      ],
      workspaceChannels: [
        workspaceChannel({ id: 'w1', name: 'いぬ' }),
        workspaceChannel({ id: 'w2', name: 'あり' }),
        workspaceChannel({ id: 'w2-thread', name: 'スレッド', parentChannelId: 'w2' }),
      ],
      dms: [],
      sorts: { projects: 'startDate', channels: 'name', dms: 'name' },
      pinnedProjectIds: new Set(['project-c']),
    })
    expect(ids).toEqual(['c', 'b', 'b-ms', 'a', 'w2', 'w2-thread', 'w1'])
  })
})
