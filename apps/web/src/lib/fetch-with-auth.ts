// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { createClient } from '@/lib/supabase/client'

let sessionCheck: Promise<void> | null = null

/**
 * 401 を受けたら、セッションが失効していないかを更新して確かめる。
 * ほかの端末でパスワードを変えると、このブラウザの JWT は期限内でも API に拒否される。Middleware は JWT だけを見て
 * ログイン画面から /chats へ戻すため、Cookie を消さないと期限までログインし直せない。
 * 失効していれば更新に失敗して SDK が Cookie を消すので、読み込み直して Middleware にログイン画面へ送らせる
 * （招待など公開ページはその場に残る）。通信の失敗では Cookie が残るため、何もしない
 */
function leaveIfSessionEnded(auth: ReturnType<typeof createClient>['auth']): Promise<void> {
  sessionCheck ??= (async () => {
    const { error } = await auth.refreshSession()
    if (!error) return
    const { data } = await auth.getSession()
    if (!data.session) window.location.reload()
  })()
    .catch((error: unknown) => console.error('[fetchWithAuth] session check failed:', error))
    .finally(() => {
      sessionCheck = null
    })
  return sessionCheck
}

export async function fetchWithAuth(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL']
  const supabaseKey = process.env['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']

  if (!supabaseUrl || !supabaseKey) {
    return fetch(input, init)
  }

  const supabase = createClient()
  const { data: { session } } = await supabase.auth.getSession()

  const reqHeaders = new Headers(init?.headers)
  if (session?.access_token) {
    reqHeaders.set('Authorization', `Bearer ${session.access_token}`)
  }

  const response = await fetch(input, { ...init, headers: reqHeaders })
  if (response.status === 401 && session) void leaveIfSessionEnded(supabase.auth)
  return response
}
