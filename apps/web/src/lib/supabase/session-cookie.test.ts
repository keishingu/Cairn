// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEGACY_SESSION_DEADLINE, migrateLegacySessionCookies, readSessionCookies, sessionCookieOptions } from './session-cookie'

describe('セッション Cookie', () => {
  const secure = sessionCookieOptions(true)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: LEGACY_SESSION_DEADLINE - 1 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('本番では __Host- 接頭辞と Secure を付ける', () => {
    expect(secure).toEqual({ name: '__Host-cairn-auth-token', path: '/', sameSite: 'lax', secure: true })
  })

  it('http で開くローカル開発では、保存できるよう接頭辞も Secure も付けない', () => {
    expect(sessionCookieOptions(false)).toMatchObject({ name: 'cairn-auth-token', secure: false })
  })

  it('分割された旧 Cookie を順番を保って移し、旧 Cookie を消す', () => {
    const changes = migrateLegacySessionCookies(
      [{ name: 'sb-ref-auth-token.0', value: 'a' }, { name: 'sb-ref-auth-token.1', value: 'b' }, { name: 'other', value: 'c' }],
      secure,
    )
    expect(changes.map(({ name, value, options }) => [name, value, options.maxAge === 0])).toEqual([
      ['__Host-cairn-auth-token.0', 'a', false],
      ['sb-ref-auth-token.0', '', true],
      ['__Host-cairn-auth-token.1', 'b', false],
      ['sb-ref-auth-token.1', '', true],
    ])
    expect(changes[0]?.options).toMatchObject({ secure: true, path: '/', sameSite: 'lax' })
  })

  it('新しい Cookie があれば古い値で上書きせず、旧 Cookie だけを消す', () => {
    const changes = migrateLegacySessionCookies(
      [{ name: '__Host-cairn-auth-token.0', value: 'new' }, { name: 'sb-ref-auth-token', value: 'old' }],
      secure,
    )
    expect(changes.map(({ name }) => name)).toEqual(['sb-ref-auth-token'])
  })

  it('OAuth 途中の code verifier は移さない', () => {
    expect(migrateLegacySessionCookies([{ name: 'sb-ref-auth-token-code-verifier', value: 'x' }], secure)).toEqual([])
  })

  it('移行前のタブからの API リクエストは、旧 Cookie を新しい名前として読む', () => {
    expect(readSessionCookies([{ name: 'sb-ref-auth-token.0', value: 'a' }], secure.name)).toEqual([
      { name: '__Host-cairn-auth-token.0', value: 'a' },
    ])
    const current = [{ name: '__Host-cairn-auth-token', value: 'new' }, { name: 'sb-ref-auth-token', value: 'old' }]
    expect(readSessionCookies(current, secure.name)).toEqual(current)
  })

  it('期限を過ぎたら旧 Cookie を引き継がず、消すだけにする', () => {
    vi.setSystemTime(LEGACY_SESSION_DEADLINE)
    const legacy = [{ name: 'sb-ref-auth-token', value: 'old' }]
    expect(readSessionCookies(legacy, secure.name)).toEqual(legacy)
    expect(migrateLegacySessionCookies(legacy, secure).map(({ name, options }) => [name, options.maxAge])).toEqual([
      ['sb-ref-auth-token', 0],
    ])
  })
})
