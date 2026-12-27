// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from 'vitest'

const PROJECT_ID = '10000000-0000-4000-8000-000000000001'
const TAG_A = '20000000-0000-4000-8000-000000000001'
const TAG_B = '20000000-0000-4000-8000-000000000002'

const { db, tx, insertValues } = vi.hoisted(() => ({
  db: { select: vi.fn(), transaction: vi.fn() },
  tx: { select: vi.fn(), update: vi.fn(), delete: vi.fn(), insert: vi.fn() },
  insertValues: vi.fn(),
}))

vi.mock('@/lib/get-auth-context', () => ({
  getAuthContext: async () => ({ ctx: { userId: 'user', workspaceId: 'ws', role: 'member' }, error: null }),
}))
vi.mock('@/lib/permissions', () => ({ requireRole: () => null, requireProjectAccess: async () => null }))
vi.mock('@/lib/chat/post-project-update-message', () => ({
  lockProjectUpdateChannel: vi.fn(),
  postProjectUpdateMessage: vi.fn(),
}))
vi.mock('@cairn/db', () => ({
  db,
  projects: {},
  projectStatuses: {},
  projectTags: { projectId: 'pt.projectId' },
  tags: { id: 'tag.id', workspaceId: 'tag.workspaceId' },
}))
vi.mock('drizzle-orm', () => ({ and: vi.fn(), eq: vi.fn(), inArray: vi.fn() }))

function query(rows: unknown[]) {
  const promise = Promise.resolve(rows)
  const chain: Record<string, unknown> = { then: promise.then.bind(promise) }
  for (const m of ['from', 'where', 'for', 'limit', 'set', 'returning']) chain[m] = vi.fn(() => chain)
  return chain
}

async function patch(tagIds: string[]) {
  const { PATCH } = await import('./route')
  return PATCH(
    new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ tagIds }) }),
    { params: Promise.resolve({ id: PROJECT_ID }) },
  )
}

describe('PATCH /api/projects/[id] のタグ', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.select.mockReturnValue(query([{ id: PROJECT_ID, startDate: null, endDate: null }]))
    db.transaction.mockImplementation((run: (t: typeof tx) => unknown) => run(tx))
    tx.select.mockReturnValueOnce(query([{ startDate: null, endDate: null, location: null }]))
    tx.update.mockReturnValue(query([{ id: PROJECT_ID }]))
    tx.delete.mockReturnValue(query([]))
    tx.insert.mockReturnValue({ values: insertValues })
  })

  it('付いているタグを、送られた複数のタグに置き換える', async () => {
    tx.select.mockReturnValueOnce(query([{ id: TAG_A }, { id: TAG_B }]))
    expect((await patch([TAG_A, TAG_B])).status).toBe(200)
    expect(tx.delete).toHaveBeenCalledTimes(1)
    expect(insertValues).toHaveBeenCalledWith([
      { projectId: PROJECT_ID, tagId: TAG_A },
      { projectId: PROJECT_ID, tagId: TAG_B },
    ])
  })

  it('空配列ならすべて外す', async () => {
    expect((await patch([])).status).toBe(200)
    expect(tx.delete).toHaveBeenCalledTimes(1)
    expect(tx.insert).not.toHaveBeenCalled()
  })

  it('ワークスペースに無いタグが混ざっていたら、今のタグを残して 422 を返す', async () => {
    tx.select.mockReturnValueOnce(query([{ id: TAG_A }]))
    expect((await patch([TAG_A, TAG_B])).status).toBe(422)
    expect(tx.delete).not.toHaveBeenCalled()
  })

  it('同じタグの重複は受け付けない', async () => {
    expect((await patch([TAG_A, TAG_A])).status).toBe(422)
    expect(db.transaction).not.toHaveBeenCalled()
  })
})
