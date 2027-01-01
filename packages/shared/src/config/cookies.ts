// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

// 本番（HTTPS）の Cookie は Secure と `__Host-` 接頭辞を付け、サブドメインや平文 HTTP から上書きさせない。
// ローカル開発は LAN の実機から http で開くため、どちらも付けない（付けるとブラウザが保存しない）。
export const SECURE_COOKIES = process.env['NODE_ENV'] === 'production'

export const HOST_COOKIE_PREFIX = '__Host-'

export function hostCookieName(name: string, secure: boolean = SECURE_COOKIES): string {
  return secure ? `${HOST_COOKIE_PREFIX}${name}` : name
}

/** 接頭辞付きの Cookie を読む。無ければ、接頭辞を付ける前に保存された値を読む */
export function readHostCookie(
  get: (name: string) => string | undefined,
  name: string,
  secure: boolean = SECURE_COOKIES,
): string | undefined {
  return get(hostCookieName(name, secure)) ?? get(name)
}

/** `document.cookie` 形式の文字列から値を取り出す（デコードはしない） */
export function cookieValueFromHeader(cookieHeader: string, name: string): string | undefined {
  for (const part of cookieHeader.split(/;\s*/)) {
    if (part.startsWith(`${name}=`)) return part.slice(name.length + 1)
  }
  return undefined
}

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365

/** ブラウザで1年保存する設定用 Cookie（表示設定・選択中のワークスペース）の `document.cookie` への代入文字列 */
export function serializePreferenceCookie(name: string, value: string, secure: boolean = SECURE_COOKIES): string {
  return `${hostCookieName(name, secure)}=${value}; path=/; max-age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure ? '; Secure' : ''}`
}
