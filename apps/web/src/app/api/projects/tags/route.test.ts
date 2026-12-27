// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from 'vitest'

const TAG = { id: '20000000-0000-4000-8000-000000000001', name: 'アイスクライミング', color: 'blue' }

const { getAuthContext, db } = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  db: { select: vi.fn(), insert: vi.fn(), update: vi.fn(), delete: vi.fn() },
}))

vi.mock('@/lib/get-auth-context', () => ({ getAuthContext }))
vi.mock('@cairn/db', () => ({
  db,
  tags: { id: 'tag.id', workspaceId: 'tag.workspaceId', name: 'tag.name', color: 'tag.color' },
}))
vi.mock('drizzle-orm', () => ({ and: vi.fn(), asc: vi.fn(), eq: vi.fn() }))

function query(rows: unknown[], error?: unknown) {
  const promise = error ? Promise.reject(error) : Promise.resolve(rows)
  promise.catch(() => {})
  const chain: Record<string, ReturnType<typeof vi.fn> | unknown> = { then: promise.then.bind(promise) }
  for (const m of ['from', 'where', 'orderBy', 'values', 'set', 'returning']) chain[m] = vi.fn(() => chain)
  return chain
}

const signIn = (role: string) => getAuthContext.mockResolvedValue({ ctx: { workspaceId: 'ws', role }, error: null })
const request = (method: string, body?: unknown) =>
  new Request('http://localhost', { method, ...(body ? { body: JSON.stringify(body) } : {}) })
const params = { params: Promise.resolve({ tagId: TAG.id }) }

describe('/api/projects/tags', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    signIn('admin')
  })

  it('member も一覧を取得できる', async () => {
    signIn('member')
    db.select.mockReturnValue(query([TAG]))
    const { GET } = await import('./route')
    expect(await (await GET()).json()).toEqual([TAG])
  })

  it('member は追加・変更・削除できない', async () => {
    signIn('member')
    const { POST } = await import('./route')
    const { PATCH, DELETE } = await import('./[tagId]/route')
    expect((await POST(request('POST', TAG))).status).toBe(403)
    expect((await PATCH(request('PATCH', TAG), params)).status).toBe(403)
    expect((await DELETE(request('DELETE'), params)).status).toBe(403)
    expect(db.insert).not.toHaveBeenCalled()
    expect(db.update).not.toHaveBeenCalled()
    expect(db.delete).not.toHaveBeenCalled()
  })

  it('admin は名前と色を決めて追加できる', async () => {
    const chain = query([TAG])
    db.insert.mockReturnValue(chain)
    const { POST } = await import('./route')
    const res = await POST(request('POST', { name: ' アイスクライミング ', color: 'blue' }))
    expect(res.status).toBe(201)
    expect(chain['values']).toHaveBeenCalledWith({ workspaceId: 'ws', name: 'アイスクライミング', color: 'blue' })
  })

  it('同じ名前は 409、別ワークスペースのタグは 404 を返す', async () => {
    db.insert.mockReturnValue(query([], { code: '23505' }))
    db.update.mockReturnValue(query([]))
    db.delete.mockReturnValue(query([]))
    const { POST } = await import('./route')
    const { PATCH, DELETE } = await import('./[tagId]/route')
    expect((await POST(request('POST', { name: 'アイス', color: 'blue' }))).status).toBe(409)
    expect((await PATCH(request('PATCH', { name: 'アイス' }), params)).status).toBe(404)
    expect((await DELETE(request('DELETE'), params)).status).toBe(404)
  })
})
