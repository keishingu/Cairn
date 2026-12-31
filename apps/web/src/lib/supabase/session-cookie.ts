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
// 旧名の code verifier は読み替えない。旧名は別のサブドメインからも書けるため、他人のログインを完了させられてしまう
// （配備をまたいだログインは、やり直せば済む）
const LEGACY_SESSION_COOKIE = /^sb-[^=;]*?-auth-token(\.\d+)?$/

/**
 * 旧名の Cookie を新しい名前として読む。API は Middleware を通らないため、移行前のタブから届くリクエストに使う
 */
export function readSessionCookies(
  cookies: Array<{ name: string; value: string }>,
  targetName: string = sessionCookieOptions().name,
): Array<{ name: string; value: string }> {
  if (cookies.some(({ name }) => name === targetName || name.startsWith(`${targetName}.`))) return cookies
  return cookies.map((cookie) => {
    const match = LEGACY_SESSION_COOKIE.exec(cookie.name)
    return match ? { name: `${targetName}${match[1] ?? ''}`, value: cookie.value } : cookie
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
