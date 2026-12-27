// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ProfileAttributeColor } from './profile-attributes'

/** 1プロジェクトに付けられるタグの上限 */
export const MAX_TAGS_PER_PROJECT = 10

export interface ProjectTagDto {
  id: string
  name: string
  /** 色のパレットはプロフィール属性と共通 */
  color: ProfileAttributeColor
}
