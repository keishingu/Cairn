// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

/** マイルストーンの開始何分前に通知するか。0 は通知しない（日付だけのマイルストーンの前日通知も止める） */
export const MILESTONE_REMINDER_MINUTES = [0, 10, 30, 60, 1440] as const
export type MilestoneReminderMinutes = (typeof MILESTONE_REMINDER_MINUTES)[number]

export const DEFAULT_MILESTONE_REMINDER_MINUTES: MilestoneReminderMinutes = 30

export function isMilestoneReminderMinutes(value: unknown): value is MilestoneReminderMinutes {
  return MILESTONE_REMINDER_MINUTES.includes(value as MilestoneReminderMinutes)
}
