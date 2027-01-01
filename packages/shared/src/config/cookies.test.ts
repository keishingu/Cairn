// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, test } from 'vitest'
import { cookieValueFromHeader, readHostCookie, serializePreferenceCookie } from './cookies'

describe('__Host- 付きの Cookie', () => {
  const read = (header: string) => readHostCookie((name) => cookieValueFromHeader(header, name), 'cairn-accent', true)

  test('本番は接頭辞と Secure を付け、開発は付けない', () => {
    expect(serializePreferenceCookie('cairn-accent', 'blue', true)).toBe(
      '__Host-cairn-accent=blue; path=/; max-age=31536000; SameSite=Lax; Secure',
    )
    expect(serializePreferenceCookie('cairn-accent', 'blue', false)).toBe(
      'cairn-accent=blue; path=/; max-age=31536000; SameSite=Lax',
    )
  })

  test('接頭辞付きを優先し、無ければ接頭辞を付ける前の値を読む', () => {
    expect(read('cairn-accent=old; __Host-cairn-accent=new')).toBe('new')
    expect(read('a=1; cairn-accent=old')).toBe('old')
    expect(read('xcairn-accent=other')).toBeUndefined()
  })
})
