// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest'
import { isCrossOriginRequest } from './request-origin'

describe('isCrossOriginRequest', () => {
  it.each([
    ['Origin なし（画面遷移・ダウンロード）', {}, false],
    ['同じオリジン', { origin: 'https://cairn.example' }, false],
    ['別サイト', { origin: 'https://evil.example' }, true],
    ['サブドメイン', { origin: 'https://sub.cairn.example' }, true],
    ['ポート違い', { origin: 'https://cairn.example:8443' }, true],
    ['null（サンドボックス化された iframe）', { origin: 'null' }, true],
  ])('%s', (_label, headers, expected) => {
    expect(isCrossOriginRequest(new Headers({ host: 'cairn.example', ...headers }))).toBe(expected)
  })

  it('プロキシ越しでは x-forwarded-host と比べる', () => {
    const headers = new Headers({ host: 'internal', 'x-forwarded-host': 'cairn.example', origin: 'https://cairn.example' })
    expect(isCrossOriginRequest(headers)).toBe(false)
  })
})
