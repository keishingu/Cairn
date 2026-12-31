// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChangePassword } from './use-change-password'

const { signInWithPassword, updateUser } = vi.hoisted(() => ({ signInWithPassword: vi.fn(), updateUser: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithPassword, updateUser } }) }))

function change() {
  const client = new QueryClient()
  const { result } = renderHook(() => useChangePassword(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  return result.current.mutateAsync({ email: 'taro@example.com', currentPassword: 'old', newPassword: 'new-password' })
}

describe('useChangePassword', () => {
  beforeEach(() => {
    signInWithPassword.mockReset().mockResolvedValue({ error: null })
    updateUser.mockReset().mockResolvedValue({ error: null })
  })

  it('現在のパスワードを確かめてから変更する', async () => {
    await expect(change()).resolves.toBe('changed')
    expect(signInWithPassword).toHaveBeenCalledWith({ email: 'taro@example.com', password: 'old' })
    expect(updateUser).toHaveBeenCalledWith({ password: 'new-password', current_password: 'old' })
  })

  it('現在のパスワードが違えば変更しない', async () => {
    signInWithPassword.mockResolvedValue({ error: { code: 'invalid_credentials', status: 400 } })
    await expect(change()).resolves.toBe('wrong_current')
    expect(updateUser).not.toHaveBeenCalled()
  })

  it.each([
    [{ code: 'weak_password', status: 422 }, 'weak'],
    [{ code: 'same_password', status: 422 }, 'same'],
    [{ code: 'over_request_rate_limit', status: 429 }, 'rate_limited'],
  ])('変更の失敗 %o を %s として返す', async (error, expected) => {
    updateUser.mockResolvedValue({ error })
    await expect(change()).resolves.toBe(expected)
  })
})
