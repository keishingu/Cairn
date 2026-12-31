// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * PostgreSQL のエラーコードが一致するか。Drizzle はクエリのエラーを DrizzleQueryError で包み、
 * 元のエラーを cause に入れる。トランザクションの COMMIT などは包まれないため、両方を見る
 */
export function hasDatabaseErrorCode(error: unknown, code: string): boolean {
  const err = error as { code?: unknown; cause?: { code?: unknown } | null } | null | undefined
  return err?.code === code || err?.cause?.code === code
}

export function isUniqueViolation(error: unknown): boolean {
  return hasDatabaseErrorCode(error, '23505')
}
