// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import { useMutation } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'

export const MIN_PASSWORD_LENGTH = 8

export type ChangePasswordResult = 'changed' | 'wrong_current' | 'same' | 'weak' | 'rate_limited' | 'failed'

/**
 * 現在のパスワードを確かめてから新しいパスワードに変える。
 * 確認には通常のログインを使う（試行回数の制限が利用者の IP ごとに効き、サーバーにパスワードを渡さずに済む）。
 * ログインし直した新しいセッションで変更するため、「直近のログインが必要」の設定でも通る。
 * 変更すると Supabase Auth が、この端末以外のセッションをすべて失効させる
 */
async function changePassword(
  email: string,
  currentPassword: string,
  newPassword: string,
): Promise<ChangePasswordResult> {
  const { auth } = createClient()
  const { error: signInError } = await auth.signInWithPassword({ email, password: currentPassword })
  if (signInError) {
    if (signInError.code === 'invalid_credentials') return 'wrong_current'
    if (signInError.status === 429) return 'rate_limited'
    console.error('[changePassword] current password check failed:', signInError.code)
    return 'failed'
  }
  // current_password は、サーバー側で現在のパスワードを必須にする設定のために渡す
  const { error } = await auth.updateUser({ password: newPassword, current_password: currentPassword })
  if (!error) return 'changed'
  if (error.code === 'same_password') return 'same'
  if (error.code === 'weak_password') return 'weak'
  if (error.status === 429) return 'rate_limited'
  console.error('[changePassword] update failed:', error.code)
  return 'failed'
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: { email: string; currentPassword: string; newPassword: string }) =>
      changePassword(input.email, input.currentPassword, input.newPassword),
  })
}
