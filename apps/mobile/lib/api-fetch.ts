import { supabase } from './supabase'
import { API_BASE_URL as API_BASE } from './env'
import { getSelectedWorkspaceId } from './workspace-selection'
import { isDeviceOffline } from './device-offline'
import type { Session } from '@supabase/supabase-js'

let refreshing: ReturnType<typeof supabase.auth.refreshSession> | null = null

/** セッションを更新する。SDK は同時の呼び出しを順に実行して何度も更新するため、実行中のものがあれば相乗りする */
export function refreshSessionOnce(): ReturnType<typeof supabase.auth.refreshSession> {
  refreshing ??= supabase.auth.refreshSession().finally(() => {
    refreshing = null
  })
  return refreshing
}

/**
 * 401 を受けたら、セッションが失効していないかを更新して確かめる。ほかの端末でパスワードを変えると、JWT は期限内でも拒否される。
 * 失効していれば SDK が保存を消して SIGNED_OUT を送り、_layout.tsx がログイン画面へ移す。通信の失敗では何も変わらない
 */
function signOutIfSessionEnded(): void {
  refreshSessionOnce().catch((error: unknown) => console.warn('[apiFetch] session check failed:', error))
}

export async function apiFetch(
  path: string,
  init?: RequestInit,
  sessionOverride?: Session | null,
): Promise<Response> {
  // アクセストークンが切れていると、圏外の getSession は更新の再試行で約 25 秒止まり、
  // 後続の呼び出しも認証ロックで直列に待つ。届かないのは確かなので fetch の失敗と同じ形で即失敗させる
  if (!sessionOverride && (await isDeviceOffline())) throw new TypeError('Network request failed')
  // 認証直後はSecureStoreへの永続化より先にプロフィールAPIを呼ぶことがあるため、
  // 呼び出し元が取得済みのセッションを渡した場合はそれを優先する。
  const session = sessionOverride ?? (await supabase.auth.getSession()).data.session
  const headers = new Headers(init?.headers)
  headers.set('Content-Type', 'application/json')
  if (session?.access_token) {
    headers.set('Authorization', `Bearer ${session.access_token}`)
    if (!headers.has('X-Cairn-Workspace-Id')) {
      const workspaceId = await getSelectedWorkspaceId(session.user.id)
      if (workspaceId) headers.set('X-Cairn-Workspace-Id', workspaceId)
    }
  }
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  if (response.status === 401 && session) signOutIfSessionEnded()
  return response
}

export async function apiActionError(
  request: Promise<Response>,
  fallback: string,
): Promise<string | null> {
  try {
    const response = await request
    if (response.ok) return null
    const data = (await response.json().catch(() => ({}))) as { error?: string }
    return data.error ?? fallback
  } catch {
    return fallback
  }
}
