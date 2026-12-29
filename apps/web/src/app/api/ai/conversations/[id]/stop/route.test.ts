// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const USER_ID = '00000000-0000-0000-0000-000000000001'
const WORKSPACE_ID = '00000000-0000-0000-0000-000000000010'
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444'

const { mockSet, mockReturning, mockEq, mockAccess } = vi.hoisted(() => ({
  mockSet: vi.fn(),
  mockReturning: vi.fn(),
  mockEq: vi.fn(),
  mockAccess: vi.fn(),
}))
vi.mock('@/lib/get-auth-context', () => ({
  getAuthContext: vi.fn().mockResolvedValue({ ctx: { userId: USER_ID, workspaceId: WORKSPACE_ID }, error: null }),
}))
vi.mock('@/lib/ai/chat-access', () => ({ requireAiChatAccess: mockAccess }))
vi.mock('@cairn/db', () => ({
  db: { update: () => ({ set: (values: unknown) => { mockSet(values); return { where: () => ({ returning: mockReturning }) } } }) },
  aiConversations: { id: 'id', workspaceId: 'workspace_id', createdBy: 'created_by', stopRequestedMessageIds: 'stop_requested_message_ids' },
}))
vi.mock('drizzle-orm', () => ({
  and: vi.fn(),
  eq: mockEq,
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: strings }, ...values),
}))

const stop = async (body: unknown) => {
  const { POST } = await import('./route')
  return POST(new Request('http://localhost/stop', { method: 'POST', body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: 'conv-1' }),
  })
}

describe('POST /api/ai/conversations/[id]/stop', () => {
  beforeEach(() => mockAccess.mockResolvedValue(null))
  afterEach(() => vi.clearAllMocks())

  test('本人の会話にだけ、止める依頼の ID を、先の停止を消さずに足す', async () => {
    mockReturning.mockResolvedValueOnce([{ id: 'conv-1' }])
    expect((await stop({ messageId: MESSAGE_ID })).status).toBe(200)
    expect(mockSet).toHaveBeenCalledWith({
      stopRequestedMessageIds: `array_append(stop_requested_message_ids, ${MESSAGE_ID}::uuid)`,
    })
    expect(mockEq).toHaveBeenCalledWith('workspace_id', WORKSPACE_ID)
    expect(mockEq).toHaveBeenCalledWith('created_by', USER_ID)
  })

  test('他人の会話・無い会話は 404 にする', async () => {
    mockReturning.mockResolvedValueOnce([])
    expect((await stop({ messageId: MESSAGE_ID })).status).toBe(404)
  })

  test('ID が不正なら 422、/ai を使えないロールは 403 で、何も書かない', async () => {
    expect((await stop({ messageId: 'x' })).status).toBe(422)
    const { NextResponse } = await import('next/server')
    mockAccess.mockResolvedValue(NextResponse.json({ error: 'denied' }, { status: 403 }))
    expect((await stop({ messageId: MESSAGE_ID })).status).toBe(403)
    expect(mockSet).not.toHaveBeenCalled()
  })
})
