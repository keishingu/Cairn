// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CookieOptions } from '@supabase/ssr'
import { hostCookieName, SECURE_COOKIES } from '@cairn/shared'

const SESSION_COOKIE_BASE = 'cairn-auth-token'

/**
 * Supabase のセッション Cookie の名前と属性。ブラウザ・サーバー・Middleware の3つのクライアントで必ず同じものを渡す
 * （名前がずれると、ログインしていても未ログインに見える）。
 * ブラウザの Supabase クライアントが読むため HttpOnly は付けられない
 */
export function sessionCookieOptions(secure: boolean = SECURE_COOKIES): CookieOptions & { name: string } {
  return { name: hostCookieName(SESSION_COOKIE_BASE, secure), path: '/', sameSite: 'lax', secure }
}

// @supabase/ssr の既定名（sb-<project ref>-auth-token。長い値は .0 .1 … に分かれる）
const LEGACY_SESSION_COOKIE = /^sb-[^=;]*?-auth-token(\.\d+)?$/
const LEGACY_CODE_VERIFIER_COOKIE = /^sb-[^=;]*?-auth-token-code-verifier$/

/**
 * 旧名の Cookie を新しい名前として読む。API は Middleware を通らないため、移行前のタブから届くリクエストに使う
 */
export function readSessionCookies(
  cookies: Array<{ name: string; value: string }>,
  targetName: string = sessionCookieOptions().name,
): Array<{ name: string; value: string }> {
  const migrated = cookies.some(({ name }) => name === targetName || name.startsWith(`${targetName}.`))
  const verifierName = `${targetName}-code-verifier`
  const hasVerifier = cookies.some(({ name }) => name === verifierName)
  return cookies.map((cookie) => {
    const match = migrated ? null : LEGACY_SESSION_COOKIE.exec(cookie.name)
    if (match) return { name: `${targetName}${match[1] ?? ''}`, value: cookie.value }
    // Google・Apple のログイン中に配備をまたいで戻ってきた人が、コードを交換できるようにする
    if (!hasVerifier && LEGACY_CODE_VERIFIER_COOKIE.test(cookie.name)) return { name: verifierName, value: cookie.value }
    return cookie
  })
}

type CookieChange = { name: string; value: string; options: CookieOptions }

/**
 * 既定名で保存された旧セッション Cookie を新しい名前へ移す変更の一覧。旧 Cookie は消す
 * （両方残すと同じ更新トークンが二重に使われ、セッションごと失効する）。
 * 新しい名前の Cookie が既にあれば、旧 Cookie を消すだけにする
 */
export function migrateLegacySessionCookies(
  cookies: ReadonlyArray<{ name: string; value: string }>,
  target: CookieOptions & { name: string } = sessionCookieOptions(),
): CookieChange[] {
  const { name: targetName, ...attributes } = target
  const migrated = cookies.some(({ name }) => name === targetName || name.startsWith(`${targetName}.`))
  const changes: CookieChange[] = []
  for (const { name, value } of cookies) {
    const match = LEGACY_SESSION_COOKIE.exec(name)
    if (!match) continue
    // @supabase/ssr の既定と同じ 400 日
    if (!migrated) changes.push({ name: `${targetName}${match[1] ?? ''}`, value, options: { ...attributes, maxAge: 400 * 24 * 60 * 60 } })
    changes.push({ name, value: '', options: { path: '/', sameSite: 'lax', maxAge: 0 } })
  }
  return changes
}
