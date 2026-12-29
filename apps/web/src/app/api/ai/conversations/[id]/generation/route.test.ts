// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const MESSAGE_ID = '44444444-4444-4444-8444-444444444444'
const { mockLimit, mockEq, mockAccess, mockRead } = vi.hoisted(() => ({
  mockLimit: vi.fn(),
  mockEq: vi.fn(),
  mockAccess: vi.fn(),
  mockRead: vi.fn(),
}))
vi.mock('@/lib/get-auth-context', () => ({
  getAuthContext: async () => ({ ctx: { userId: 'user-1', workspaceId: 'ws-1' }, error: null }),
}))
vi.mock('@/lib/ai/chat-access', () => ({ requireAiChatAccess: mockAccess }))
vi.mock('@/lib/ai/chat-generation', () => ({ readChatGenerationState: mockRead }))
vi.mock('@cairn/db', () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ limit: mockLimit }) }) }) },
  aiConversations: { id: 'id', workspaceId: 'workspace_id', createdBy: 'created_by' },
}))
vi.mock('drizzle-orm', () => ({ and: vi.fn(), eq: mockEq }))

const read = async (messageId: string) => {
  const { GET } = await import('./route')
  return GET(new Request(`http://localhost/generation?messageId=${messageId}`), { params: Promise.resolve({ id: 'conv-1' }) })
}

describe('GET /api/ai/conversations/[id]/generation', () => {
  afterEach(() => vi.resetAllMocks())

  it('本人の会話の依頼だけ、回答の状態を返す', async () => {
    mockLimit.mockResolvedValue([{ id: 'conv-1' }])
    mockRead.mockResolvedValue({ status: 'saved' })
    const response = await read(MESSAGE_ID)
    await expect(response.json()).resolves.toEqual({ status: 'saved' })
    expect(mockEq).toHaveBeenCalledWith('workspace_id', 'ws-1')
    expect(mockEq).toHaveBeenCalledWith('created_by', 'user-1')
    expect(mockRead).toHaveBeenCalledWith('conv-1', MESSAGE_ID)
  })

  it('他人の会話は 404、ID が不正なら 422、/ai を使えないロールは 403 で、状態を読まない', async () => {
    mockLimit.mockResolvedValue([])
    expect((await read(MESSAGE_ID)).status).toBe(404)
    expect((await read('x')).status).toBe(422)
    mockAccess.mockResolvedValue(NextResponse.json({ error: 'denied' }, { status: 403 }))
    expect((await read(MESSAGE_ID)).status).toBe(403)
    expect(mockRead).not.toHaveBeenCalled()
  })
})
