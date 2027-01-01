// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * 別のサイトのページから送られたリクエストか（CSRF 対策）。Cookie で認証するリクエストだけに使う。
 * ブラウザは GET・HEAD 以外と CORS のリクエストに必ず Origin を付け、ページのスクリプトからは書き換えられない。
 * Origin の無いリクエスト（通常の画面遷移・ダウンロード）は状態を変えないため通す
 */
export function isCrossOriginRequest(headers: Pick<Headers, 'get'>): boolean {
  const origin = headers.get('origin')
  if (origin === null) return false
  const forwarded = (name: string) => headers.get(name)?.split(',')[0]?.trim()
  const host = forwarded('x-forwarded-host') || headers.get('host')
  const protocol = forwarded('x-forwarded-proto')
  try {
    const url = new URL(origin)
    return url.host !== host || (Boolean(protocol) && url.protocol !== `${protocol}:`)
  } catch {
    // サンドボックス化された iframe などの "null"
    return true
  }
}
