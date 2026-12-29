// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const WORKSPACE_ID = '10000000-0000-4000-8000-000000000001'
const USER_ID = '20000000-0000-4000-8000-000000000001'
const PROJECT_ID = '30000000-0000-4000-8000-000000000001'

const {
  mockGetWorkspaceRole,
  mockGetGuestVisibleProjectIds,
  mockDbSelect,
  mockHasTaskChannelSchema,
  mockTaskChannelVisibilityCondition,
} = vi.hoisted(() => ({
  mockGetWorkspaceRole: vi.fn(),
  mockGetGuestVisibleProjectIds: vi.fn(),
  mockDbSelect: vi.fn(),
  mockHasTaskChannelSchema: vi.fn(),
  mockTaskChannelVisibilityCondition: vi.fn(() => 'taskVisibility'),
}))

vi.mock('@/lib/access/membership', () => ({ getWorkspaceRole: mockGetWorkspaceRole }))
vi.mock('@/lib/permissions', () => ({
  getGuestVisibleProjectIds: mockGetGuestVisibleProjectIds,
}))
vi.mock('@/lib/project-tags', () => ({
  getProjectTagsByProjectIds: vi.fn(async (ids: string[]) =>
    new Map(ids.map((id) => [id, [{ id: 'tag', name: 'アイスクライミング', color: 'blue' }]])),
  ),
}))
vi.mock('@/lib/ai/search-chunks', () => ({ searchChunks: vi.fn() }))
vi.mock('@/lib/tasks/schema-readiness', () => ({ hasTaskChannelSchema: mockHasTaskChannelSchema }))
vi.mock('@/lib/tasks/visibility', () => ({ taskChannelVisibilityCondition: mockTaskChannelVisibilityCondition }))
vi.mock('@cairn/db', () => ({
  db: { select: mockDbSelect },
  projects: {
    id: 'projects.id',
    workspaceId: 'projects.workspaceId',
    title: 'projects.title',
    endDate: 'projects.endDate',
    archived: 'projects.archived',
    updatedAt: 'projects.updatedAt',
  },
  projectStatuses: { id: 'projectStatuses.id', name: 'projectStatuses.name' },
  projectMembers: { projectId: 'projectMembers.projectId', userId: 'projectMembers.userId' },
  activeWorkspaceMembers: { workspaceId: 'activeWorkspaceMembers.workspaceId', userId: 'activeWorkspaceMembers.userId' },
  projectTags: { projectId: 'projectTags.projectId', tagId: 'projectTags.tagId' },
  tags: { id: 'tags.id', workspaceId: 'tags.workspaceId', name: 'tags.name' },
  profiles: {
    id: 'profiles.id',
    displayName: 'profiles.displayName',
  },
  workspaceMembers: {
    userId: 'workspaceMembers.userId',
    workspaceId: 'workspaceMembers.workspaceId',
    displayName: 'workspaceMembers.displayName',
  },
  tasks: {
    id: 'tasks.id',
    workspaceId: 'tasks.workspaceId',
    projectId: 'tasks.projectId',
    title: 'tasks.title',
    status: 'tasks.status',
    priority: 'tasks.priority',
    assigneeId: 'tasks.assigneeId',
    dueDate: 'tasks.dueDate',
    updatedAt: 'tasks.updatedAt',
  },
}))
vi.mock('drizzle-orm', () => ({
  and: vi.fn(() => 'and'),
  count: vi.fn(() => 'count'),
  eq: vi.fn(() => 'eq'),
  gte: vi.fn(() => 'gte'),
  inArray: vi.fn(() => 'inArray'),
  isNull: vi.fn(() => 'isNull'),
  lt: vi.fn(() => 'lt'),
  lte: vi.fn(() => 'lte'),
  ne: vi.fn(() => 'ne'),
  or: vi.fn(() => 'or'),
  sql: vi.fn(() => 'sql'),
}))

function chain(result: unknown[]) {
  const promise = Promise.resolve(result)
  const value: Record<string, unknown> = {
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  }
  for (const method of ['from', 'innerJoin', 'leftJoin', 'where', 'orderBy', 'groupBy', 'limit']) value[method] = vi.fn(() => value)
  return value
}

function ctx(role: 'member' | 'guest' = 'member') {
  return { workspaceId: WORKSPACE_ID, userId: USER_ID, role }
}

describe('AI横断調査の認可', () => {
  beforeEach(() => {
    mockGetWorkspaceRole.mockResolvedValue('member')
    mockGetGuestVisibleProjectIds.mockResolvedValue([])
    mockHasTaskChannelSchema.mockResolvedValue(true)
  })

  afterEach(() => vi.clearAllMocks())

  test('非活性メンバーは調査データを取得できない', async () => {
    mockGetWorkspaceRole.mockResolvedValue(null)
    const { listResearchProjects, ResearchAccessError } = await import('./workspace-research')
    await expect(listResearchProjects(ctx())).rejects.toBeInstanceOf(ResearchAccessError)
    expect(mockDbSelect).not.toHaveBeenCalled()
  })

  test('プロジェクト一覧にタグ名を含め、タグの絞り込みは件数の上限で切る前に行う', async () => {
    const list = chain([{
      id: PROJECT_ID,
      title: '湯川',
      status: null,
      startDate: null,
      endDate: null,
      archived: false,
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      totalCount: 1,
    }])
    // 絞り込みのサブクエリが、一覧のクエリより先に組み立てられる
    mockDbSelect.mockReturnValueOnce(chain([])).mockReturnValueOnce(list)
    mockDbSelect.mockImplementation(() => chain([]))
    const { listResearchProjects } = await import('./workspace-research')

    const result = await listResearchProjects(ctx(), { tagNames: [' アイス ', ''], onlyTagged: true })

    const { tags } = await import('@cairn/db')
    const { eq, inArray } = await import('drizzle-orm')
    expect(result.items[0]?.tags).toEqual(['アイスクライミング'])
    expect(result.appliedFilters).toMatchObject({ tagNames: ['アイス'], onlyTagged: true })
    expect(eq).toHaveBeenCalledWith(tags.workspaceId, WORKSPACE_ID)
    expect(inArray).toHaveBeenCalledWith('projects.id', expect.anything())
    mockDbSelect.mockReset()
  })

  test('guestは未参加プロジェクトのタスクを取得できない', async () => {
    mockGetWorkspaceRole.mockResolvedValue('guest')
    mockGetGuestVisibleProjectIds.mockResolvedValue([])
    const { listResearchProjectTasks, ResearchAccessError } = await import('./workspace-research')
    await expect(
      listResearchProjectTasks(ctx('guest'), { projectId: PROJECT_ID }),
    ).rejects.toBeInstanceOf(ResearchAccessError)
    expect(mockDbSelect).not.toHaveBeenCalled()
  })

  test('別workspaceのproject IDはworkspace条件との突合で拒否する', async () => {
    mockDbSelect.mockReturnValueOnce(chain([]))
    const { listResearchProjectTasks, ResearchAccessError } = await import('./workspace-research')
    await expect(
      listResearchProjectTasks(ctx(), { projectId: PROJECT_ID }),
    ).rejects.toBeInstanceOf(ResearchAccessError)
    expect(mockDbSelect).toHaveBeenCalledTimes(1)
  })

  test('プロジェクトタスクにもチャンネル可視条件を適用する', async () => {
    mockDbSelect
      .mockReturnValueOnce(chain([{ id: PROJECT_ID, title: 'プロジェクト' }]))
      .mockReturnValueOnce(chain([]))
    const { listResearchProjectTasks } = await import('./workspace-research')

    await listResearchProjectTasks(ctx(), { projectId: PROJECT_ID })

    expect(mockTaskChannelVisibilityCondition).toHaveBeenCalledWith(USER_ID)
  })

  test('リスクスナップショットは50件を超えるプロジェクトの候補も集計する', async () => {
    const oldProjectId = '30000000-0000-4000-8000-000000000099'
    const projectRows = Array.from({ length: 51 }, (_, index) => ({
      id:
        index === 50 ? oldProjectId : `30000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      title: `プロジェクト${index + 1}`,
      endDate: null,
      archived: false,
      updatedAt: new Date('2026-07-01T00:00:00.000Z'),
      incompleteTaskCount: 0,
      totalTaskCount: index === 50 ? 1 : 0,
    }))
    mockDbSelect
      .mockReturnValueOnce(
        chain([
          {
            id: 'task-old-project',
            projectId: oldProjectId,
            title: '古いプロジェクトの期限超過タスク',
            status: 'todo',
            priority: 'high',
            assigneeId: 'assignee-1',
            dueDate: '2026-07-01',
            updatedAt: new Date('2026-07-01T00:00:00.000Z'),
            totalCount: 1,
          },
        ]),
      )
      .mockReturnValueOnce(chain(projectRows))

    const { getResearchRiskSnapshot } = await import('./workspace-research')
    const result = await getResearchRiskSnapshot(ctx(), {}, new Date('2026-08-05T00:00:00.000Z'))

    expect(result.coverage.projectsChecked).toBe(51)
    expect(result.risks.some((risk) => risk.taskId === 'task-old-project')).toBe(true)
  })

  test('private channelは現在の参加者だけが取得対象になる', async () => {
    const { canAccessResearchChannel } = await import('./workspace-research')
    const channel = { id: 'private-1', type: 'workspace', isPrivate: true, projectId: null }
    expect(canAccessResearchChannel(channel, { role: 'member', guestProjectIds: null }, new Set()))
      .toBe(false)
    expect(
      canAccessResearchChannel(
        channel,
        { role: 'member', guestProjectIds: null },
        new Set(['private-1']),
      ),
    ).toBe(true)
  })

  test('DMは参加者でも検索対象にしない', async () => {
    const { canAccessResearchChannel } = await import('./workspace-research')
    expect(
      canAccessResearchChannel(
        { id: 'dm-1', type: 'dm', isPrivate: false, projectId: null },
        { role: 'member', guestProjectIds: null },
        new Set(['dm-1']),
      ),
    ).toBe(false)
  })
})
