// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { inngest } from './client'
import { sendPushToUser } from '@/lib/push/send'
import type { MilestoneReminderDueEvent } from './events'

const DUE_EVENT = 'milestone/start-reminder.due' satisfies MilestoneReminderDueEvent['name']

// 5分ごとに通知時刻を過ぎたマイルストーンを探す。毎回 DB の最新の日時を見るため、日程変更に追従できる。
// Inngest は実行とステップの数で課金枠を使うので、cron 自体は step に分けず、対象があるときだけイベントを送る。
// 送り損ねても、送信記録が無い限り次の回が拾い直す
export const dispatchMilestoneReminders = inngest.createFunction(
  { id: 'dispatch-milestone-reminders', concurrency: { limit: 1 } },
  { cron: 'TZ=Asia/Tokyo */5 * * * *' },
  async () => {
    const { findDueMilestoneIds } = await import('@/lib/milestones/start-reminders')
    const milestoneIds = await findDueMilestoneIds()
    if (milestoneIds.length > 0) {
      await inngest.send(milestoneIds.map((milestoneId) => ({ name: DUE_EVENT, data: { milestoneId } })))
    }
    return { dispatched: milestoneIds.length }
  },
)

export const onMilestoneReminderDue = inngest.createFunction(
  { id: 'on-milestone-reminder-due' },
  { event: DUE_EVENT },
  async ({ event, step }) => {
    const { milestoneId } = event.data as MilestoneReminderDueEvent['data']
    const pushes = await step.run('create-notifications', async () => {
      const { createMilestoneStartReminders } = await import('@/lib/milestones/start-reminders')
      return createMilestoneStartReminders(milestoneId)
    })
    if (pushes.length === 0) return { notified: 0 }

    await step.run('send-push', async () => {
      const results = await Promise.allSettled(
        pushes.map(({ userId, ...payload }) => sendPushToUser(userId, payload)),
      )
      // 一部の失敗で全員へ送り直すと二重に届くため、再試行せず記録だけ残す（アプリ内通知は作成済み）
      for (const result of results) {
        if (result.status === 'rejected') {
          console.error('[milestone-reminder] push failed', { milestoneId, reason: result.reason as unknown })
        }
      }
    })
    return { notified: pushes.length }
  },
)
