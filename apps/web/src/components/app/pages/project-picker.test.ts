// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, test } from 'vitest'
import { sortProjectsForDate, type PickableProject } from './project-picker'

const project = (id: string, startDate: string | null, endDate: string | null = null, archived = false): PickableProject =>
  ({ id, title: id, startDate, endDate, statusColor: null, archived })

describe('sortProjectsForDate', () => {
  test('指定日に実施中のものを先頭に、残りを開始日の新しい順に並べ、日程なしは末尾・アーカイブ済みは除く', () => {
    const result = sortProjectsForDate([
      project('日程なし', null),
      project('過去', '2026-01-01', '2026-01-03'),
      project('未来', '2027-05-01'),
      project('実施中', '2026-12-26', '2027-01-04'),
      project('アーカイブ', '2026-12-26', '2027-01-04', true),
    ], '2027-01-04')

    expect(result.map(p => p.id)).toEqual(['実施中', '未来', '過去', '日程なし'])
  })
})
