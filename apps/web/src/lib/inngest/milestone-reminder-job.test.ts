// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, test, vi } from 'vitest'

type Handler = (args: unknown) => Promise<unknown>
const { handlers, send, sendPushToUser, findDueMilestoneIds, createMilestoneStartReminders } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  send: vi.fn(),
  sendPushToUser: vi.fn(),
  findDueMilestoneIds: vi.fn(),
  createMilestoneStartReminders: vi.fn(),
}))

vi.mock('./client', () => ({
  inngest: {
    createFunction: (options: { id: string }, _trigger: unknown, handler: Handler) => {
      handlers.set(options.id, handler)
      return { options }
    },
    send,
  },
}))
vi.mock('@/lib/push/send', () => ({ sendPushToUser }))
vi.mock('@/lib/milestones/start-reminders', () => ({ findDueMilestoneIds, createMilestoneStartReminders }))

import './milestone-reminder-job'

beforeEach(() => vi.clearAllMocks())

describe('dispatchMilestoneReminders', () => {
  test('対象がなければイベントを送らない', async () => {
    findDueMilestoneIds.mockResolvedValue([])
    await handlers.get('dispatch-milestone-reminders')!({})
    expect(send).not.toHaveBeenCalled()
  })

  test('対象のマイルストーンごとにイベントを送る', async () => {
    findDueMilestoneIds.mockResolvedValue(['m1', 'm2'])
    await handlers.get('dispatch-milestone-reminders')!({})
    expect(send).toHaveBeenCalledWith([
      { name: 'milestone/start-reminder.due', data: { milestoneId: 'm1' } },
      { name: 'milestone/start-reminder.due', data: { milestoneId: 'm2' } },
    ])
  })
})

describe('onMilestoneReminderDue', () => {
  const run = vi.fn((_name: string, callback: () => unknown) => Promise.resolve(callback()))
  const invoke = () =>
    handlers.get('on-milestone-reminder-due')!({ event: { data: { milestoneId: 'm1' } }, step: { run } })

  test('通知を作れた宛先だけに Push を送り、1人の失敗で他の人を巻き込まない', async () => {
    const push = { workspaceId: 'w1', title: 't', body: 'b', url: '/chats/c1' }
    createMilestoneStartReminders.mockResolvedValue([{ userId: 'u1', ...push }, { userId: 'u2', ...push }])
    sendPushToUser.mockRejectedValueOnce(new Error('push down'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(invoke()).resolves.toEqual({ notified: 2 })
    expect(sendPushToUser).toHaveBeenCalledWith('u2', push)
    expect(consoleError).toHaveBeenCalledOnce()
    consoleError.mockRestore()
  })

  test('送信済みなら Push を送らない', async () => {
    createMilestoneStartReminders.mockResolvedValue([])
    await expect(invoke()).resolves.toEqual({ notified: 0 })
    expect(sendPushToUser).not.toHaveBeenCalled()
  })
})
