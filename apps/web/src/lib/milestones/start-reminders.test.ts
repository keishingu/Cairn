// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, test } from 'vitest'
import { milestoneReminderText, milestoneStartsAt } from './start-reminders'

describe('milestoneStartsAt', () => {
  test('日付と時刻を日本時間として解釈し、時刻がなければ当日の0時にする', () => {
    expect(milestoneStartsAt('2026-12-28', '19:30:00').toISOString()).toBe('2026-12-28T10:30:00.000Z')
    expect(milestoneStartsAt('2026-12-28', null).toISOString()).toBe('2026-12-27T15:00:00.000Z')
  })
})

describe('milestoneReminderText', () => {
  const milestone = { title: '事前ミーティング', projectTitle: '冬合宿', startDate: '2026-12-28', startTime: '19:30:00' }

  test('受信者の言語で、開始日時とプロジェクト名を入れる', () => {
    expect(milestoneReminderText('ja', milestone)).toEqual({
      title: '開始予定: 事前ミーティング',
      body: '12月28日(月) 19:30 · 冬合宿',
    })
    expect(milestoneReminderText('en', milestone).title).toBe('Upcoming: 事前ミーティング')
  })

  test('開始時刻がなければ日付だけを出す', () => {
    expect(milestoneReminderText('ja', { ...milestone, startTime: null }).body).toBe('12月28日(月) · 冬合宿')
  })
})
