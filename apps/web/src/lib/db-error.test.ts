// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { DrizzleQueryError } from 'drizzle-orm/errors'
import { describe, expect, it } from 'vitest'
import { hasDatabaseErrorCode, isUniqueViolation } from './db-error'

describe('DB エラーの判定', () => {
  const pgError = Object.assign(new Error('duplicate key'), { code: '23505' })

  it('Drizzle に包まれたエラーも、包まれていないエラーも判定する', () => {
    expect(isUniqueViolation(pgError)).toBe(true)
    expect(isUniqueViolation(new DrizzleQueryError('insert', [], pgError))).toBe(true)
    expect(hasDatabaseErrorCode(new Error('other'), '23505')).toBe(false)
    expect(hasDatabaseErrorCode(null, '23505')).toBe(false)
  })

  it('クエリのパラメータ（トークンや本文）をエラー文と列挙できるプロパティに出さない（patches/drizzle-orm）', () => {
    const error = new DrizzleQueryError('insert into t values ($1)', ['secret-value'], pgError)
    expect(error.message).not.toContain('secret-value')
    expect(JSON.stringify({ ...error })).not.toContain('secret-value')
    expect(error.stack).not.toContain('secret-value')
  })
})
