// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHAT_GENERATION_LIMIT_MS, finishChatGenerationInBackground, readChatGenerationState } from './chat-generation'

const { results, mockDelete, afterTasks } = vi.hoisted(() => ({
  results: [] as unknown[][],
  mockDelete: vi.fn(),
  afterTasks: [] as Array<() => Promise<void>>,
}))
vi.mock('next/server', () => ({ after: (task: () => Promise<void>) => { afterTasks.push(task) } }))
vi.mock('drizzle-orm', () => ({ and: vi.fn(), eq: (_column: unknown, value: unknown) => value }))
vi.mock('@cairn/db', () => {
  const chain: Record<string, unknown> = {}
  for (const name of ['from', 'where']) chain[name] = () => chain
  chain['limit'] = () => Promise.resolve(results.shift() ?? [])
  return { db: { select: () => chain, delete: () => ({ where: mockDelete }) }, aiChatGenerations: {}, aiMessages: {} }
})

afterEach(() => {
  results.length = 0
  afterTasks.length = 0
  mockDelete.mockReset()
})

describe('生成中の回答の状態', () => {
  it('記録があれば生成中とし、打ち切りまでの残り時間を返す', async () => {
    results.push([{ startedAt: new Date(Date.now() - 15_000) }])
    const state = await readChatGenerationState('c', 'm')
    expect(state.status).toBe('generating')
    expect((state as { remainingMs: number }).remainingMs).toBeLessThanOrEqual(CHAT_GENERATION_LIMIT_MS - 15_000)
  })

  it('記録が無ければ、保存されていれば保存済み、されていなければ失敗とする', async () => {
    results.push([], [{ id: 'm' }])
    expect(await readChatGenerationState('c', 'm')).toEqual({ status: 'saved' })
    results.push([], [])
    expect(await readChatGenerationState('c', 'm')).toEqual({ status: 'missing' })
  })

  it('打ち切られて残った古い記録は、生成中とみなさない', async () => {
    results.push([{ startedAt: new Date(Date.now() - CHAT_GENERATION_LIMIT_MS - 1) }], [])
    expect(await readChatGenerationState('c', 'm')).toEqual({ status: 'missing' })
  })

  it('生成が終わるまで記録を消さず、失敗で終わっても消す', async () => {
    let fail: (error: Error) => void = () => undefined
    finishChatGenerationInBackground('m', new Promise<void>((_resolve, reject) => { fail = reject }))
    const task = afterTasks[0]!()
    await Promise.resolve()
    expect(mockDelete).not.toHaveBeenCalled()
    fail(new Error('生成に失敗'))
    await expect(task).rejects.toThrow('生成に失敗')
    expect(mockDelete).toHaveBeenCalledWith('m')
  })
})
