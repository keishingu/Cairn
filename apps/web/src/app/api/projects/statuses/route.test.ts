// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db } = vi.hoisted(() => ({ db: { select: vi.fn(), insert: vi.fn(), update: vi.fn() } }))

vi.mock('@/lib/get-auth-context', () => ({
  getAuthContext: async () => ({ ctx: { userId: 'user', workspaceId: 'ws', role: 'admin' }, error: null }),
}))
vi.mock('@cairn/db', () => ({ db, projectStatuses: {} }))
vi.mock('drizzle-orm', () => ({ and: vi.fn(), eq: vi.fn(), max: vi.fn(), sql: vi.fn() }))

const duplicate = { returning: () => Promise.reject({ code: '23505' }) }
const request = (method: string) =>
  new Request('http://localhost', { method, body: JSON.stringify({ name: '計画中' }) })

describe('ステータス名の重複', () => {
  beforeEach(() => vi.resetAllMocks())

  it('追加は 409 と理由を返す', async () => {
    db.select.mockReturnValue({ from: () => ({ where: async () => [{ m: 1 }] }) })
    db.insert.mockReturnValue({ values: () => duplicate })
    const { POST } = await import('./route')
    const res = await POST(request('POST'))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: '同じ名前のステータスがすでにあります' })
  })

  it('名前の変更は 409 と理由を返す', async () => {
    db.update.mockReturnValue({ set: () => ({ where: () => duplicate }) })
    const { PATCH } = await import('./[id]/route')
    const res = await PATCH(request('PATCH'), { params: Promise.resolve({ id: 's1' }) })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: '同じ名前のステータスがすでにあります' })
  })
})
