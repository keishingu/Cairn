// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const PROJECT_ID = '00000000-0000-0000-0000-000000000099'
const MEMBER_A = '00000000-0000-0000-0000-000000000010'
const MEMBER_B = '00000000-0000-0000-0000-000000000011'

const { mockGetAuthContext, mockRequireRole, mockDb } = vi.hoisted(() => {
  const mockGetAuthContext = vi.fn().mockResolvedValue({
    ctx: {
      userId: '00000000-0000-0000-0000-000000000001',
      workspaceId: '00000000-0000-0000-0000-000000000010',
      role: 'admin',
    },
    error: null,
  })
  const mockRequireRole = vi.fn().mockReturnValue(null)
  const mockDb = {
    insert: vi.fn(),
    select: vi.fn(),
    transaction: vi.fn(),
  }
  mockDb.transaction.mockImplementation((run: (tx: typeof mockDb) => unknown) => run(mockDb))
  return { mockGetAuthContext, mockRequireRole, mockDb }
})

vi.mock('@/lib/get-auth-context', () => ({ getAuthContext: mockGetAuthContext }))
vi.mock('@/lib/permissions', () => ({ requireRole: mockRequireRole }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('@cairn/db', () => ({
  db: mockDb,
  projects: {
    id: 'p.id',
    workspaceId: 'p.workspaceId',
    title: 'p.title',
    description: 'p.description',
    statusId: 'p.statusId',
    startDate: 'p.startDate',
    endDate: 'p.endDate',
    coverPhotoUrl: 'p.coverPhotoUrl',
    location: 'p.location',
    placeId: 'p.placeId',
    createdBy: 'p.createdBy',
  },
  channels: {
    workspaceId: 'c.workspaceId',
    projectId: 'c.projectId',
    type: 'c.type',
  },
  projectMembers: {
    projectId: 'pm.projectId',
    userId: 'pm.userId',
    role: 'pm.role',
    roleId: 'pm.roleId',
    attendance: 'pm.attendance',
  },
  projectRoles: {
    id: 'prr.id',
    workspaceId: 'prr.workspaceId',
    legacyRole: 'prr.legacyRole',
  },
  projectStatuses: {
    id: 'ps.id',
    workspaceId: 'ps.workspaceId',
    name: 'ps.name',
    color: 'ps.color',
  },
  projectTags: { projectId: 'pt.projectId', tagId: 'pt.tagId' },
  tags: { id: 'tag.id', workspaceId: 'tag.workspaceId', name: 'tag.name', color: 'tag.color' },
  workspaceMembers: {
    workspaceId: 'wm.workspaceId',
    userId: 'wm.userId',
    displayName: 'wm.displayName',
    avatarUrl: 'wm.avatarUrl',
  },
  activeWorkspaceMembers: {
    workspaceId: 'awm.workspaceId',
    userId: 'awm.userId',
  },
  profiles: {
    id: 'pr.id',
    displayName: 'pr.displayName',
  },
}))

vi.mock('drizzle-orm', () => ({
  eq: vi.fn((...args: unknown[]) => ({ op: 'eq', args })),
  and: vi.fn((...args: unknown[]) => ({ op: 'and', args })),
  asc: vi.fn(),
  count: vi.fn(() => 'count'),
  inArray: vi.fn(() => 'inArray'),
  sql: vi.fn(() => 'sql'),
}))

describe('POST /api/projects', () => {
  beforeEach(() => {
    process.env['DATABASE_URL'] = 'postgresql://test'
  })

  afterEach(() => {
    delete process.env['DATABASE_URL']
    vi.clearAllMocks()
  })

  it('別ワークスペースのステータスは保存しない', async () => {
    const where = vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([]) })
    mockDb.select.mockReturnValueOnce({ from: vi.fn().mockReturnValue({ where }) })
    const { POST } = await import('./route')
    const res = await POST(new Request('http://localhost/api/projects', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '新規', statusId: '00000000-0000-0000-0000-000000000123' }),
    }))
    expect(res.status).toBe(422)
    expect(mockDb.insert).not.toHaveBeenCalled()
    expect(where).toHaveBeenCalledWith({ op: 'and', args: [
      { op: 'eq', args: ['ps.id', '00000000-0000-0000-0000-000000000123'] },
      { op: 'eq', args: ['ps.workspaceId', '00000000-0000-0000-0000-000000000010'] },
    ] })
  })

  it('同じワークスペースのステータスを保存して返す', async () => {
    const statusId = '00000000-0000-0000-0000-000000000123'
    mockDb.select.mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [{ name: '進行中', color: '#123456' }] }) }) })
    const values = vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([{ id: PROJECT_ID, title: '新規' }]) })
    mockDb.insert.mockReturnValueOnce({ values }).mockReturnValueOnce({ values: vi.fn().mockResolvedValue(undefined) })
    const { POST } = await import('./route')
    const res = await POST(new Request('http://localhost/api/projects', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '新規', statusId }),
    }))
    expect(res.status).toBe(201)
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ statusId }))
    expect(await res.json()).toMatchObject({ statusName: '進行中', statusColor: '#123456' })
  })

  const TAG_A = '00000000-0000-4000-8000-0000000000a1'
  const TAG_B = '00000000-0000-4000-8000-0000000000a2'
  const postWithTags = async () => {
    const { POST } = await import('./route')
    return POST(new Request('http://localhost/api/projects', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '湯川', tagIds: [TAG_A, TAG_B] }),
    }))
  }

  it('選んだ複数のタグを保存して返す', async () => {
    const rows = [{ id: TAG_A, name: 'アイス', color: 'blue' }, { id: TAG_B, name: 'フリー', color: 'amber' }]
    mockDb.select.mockReturnValueOnce({ from: () => ({ where: () => ({ orderBy: async () => rows }) }) })
    mockDb.select.mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => rows }) }) })
    const tagValues = vi.fn().mockResolvedValue(undefined)
    mockDb.insert
      .mockReturnValueOnce({ values: () => ({ returning: async () => [{ id: PROJECT_ID, title: '湯川' }] }) })
      .mockReturnValueOnce({ values: vi.fn().mockResolvedValue(undefined) })
      .mockReturnValueOnce({ values: tagValues })
    const res = await postWithTags()
    expect(res.status).toBe(201)
    expect(tagValues).toHaveBeenCalledWith([
      { projectId: PROJECT_ID, tagId: TAG_A },
      { projectId: PROJECT_ID, tagId: TAG_B },
    ])
    expect(await res.json()).toMatchObject({ tags: rows })
  })

  it('確認の後にタグが削除されていたら、プロジェクトを作らず 422 を返す', async () => {
    const rows = [{ id: TAG_A, name: 'アイス', color: 'blue' }, { id: TAG_B, name: 'フリー', color: 'amber' }]
    mockDb.select
      .mockReturnValueOnce({ from: () => ({ where: () => ({ orderBy: async () => rows }) }) })
      .mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => [rows[0]] }) }) })
    const res = await postWithTags()
    expect(res.status).toBe(422)
    expect(mockDb.insert).not.toHaveBeenCalled()
  })

  it('ワークスペースに無いタグが混ざっていたらプロジェクトを作らない', async () => {
    mockDb.select.mockReturnValueOnce({ from: () => ({ where: () => ({ orderBy: async () => [{ id: TAG_A, name: 'アイス', color: 'blue' }] }) }) })
    const res = await postWithTags()
    expect(res.status).toBe(422)
    expect(mockDb.insert).not.toHaveBeenCalled()
  })

  it('作成者を project_members に自動追加しない', async () => {
    let insertCount = 0

    mockDb.insert.mockImplementation(() => {
      insertCount += 1

      if (insertCount === 1) {
        return {
          values: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{
              id: PROJECT_ID,
              title: '新規プロジェクト',
              description: null,
              startDate: null,
              endDate: null,
              coverPhotoUrl: null,
              location: null,
            }]),
          }),
        }
      }

      return {
        values: vi.fn().mockResolvedValue(undefined),
      }
    })

    const { POST } = await import('./route')
    const res = await POST(new Request('http://localhost/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '新規プロジェクト',
      }),
    }))

    expect(res.status).toBe(201)
    const body = await res.json() as { memberCount: number; isJoined: boolean }
    expect(body.memberCount).toBe(0)
    expect(body.isJoined).toBe(false)
    expect(mockDb.insert).toHaveBeenCalledTimes(2)
  })

  it('指定した複数メンバーを project_members に追加する', async () => {
    const selectChain = (result: unknown[]) => {
      const p = Promise.resolve(result)
      const c: Record<string, unknown> = {
        then: p.then.bind(p),
        catch: p.catch.bind(p),
        finally: p.finally.bind(p),
      }
      for (const m of ['from', 'where', 'leftJoin']) c[m] = vi.fn().mockReturnValue(c)
      return c
    }

    let insertCount = 0
    mockDb.select
      .mockReturnValueOnce(selectChain([{ userId: MEMBER_A }, { userId: MEMBER_B }]))
      .mockReturnValueOnce(selectChain([{ id: 'role-member' }]))
      .mockReturnValueOnce(selectChain([
        { userId: MEMBER_A, displayName: 'Alice', avatarUrl: 'https://example.com/a.png' },
        { userId: MEMBER_B, displayName: 'Bob', avatarUrl: null },
      ]))

    mockDb.insert.mockImplementation(() => {
      insertCount += 1

      if (insertCount === 1) {
        return {
          values: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{
              id: PROJECT_ID,
              title: '新規プロジェクト',
              description: null,
              startDate: null,
              endDate: null,
              coverPhotoUrl: null,
              location: null,
            }]),
          }),
        }
      }

      return {
        values: vi.fn().mockResolvedValue(undefined),
      }
    })

    const { POST } = await import('./route')
    const res = await POST(new Request('http://localhost/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '新規プロジェクト',
        memberUserIds: [MEMBER_A, MEMBER_B],
      }),
    }))

    expect(res.status).toBe(201)
    const body = await res.json() as { memberCount: number; memberNames: string[]; isJoined: boolean }
    expect(body.memberCount).toBe(2)
    expect(body.memberNames).toEqual(['Alice', 'Bob'])
    expect(body.isJoined).toBe(false)
    expect(mockDb.insert).toHaveBeenCalledTimes(3)
  })
})
