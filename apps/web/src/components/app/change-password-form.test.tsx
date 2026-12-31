// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChangePasswordForm } from './change-password-form'

const { signInWithPassword, updateUser } = vi.hoisted(() => ({ signInWithPassword: vi.fn(), updateUser: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithPassword, updateUser } }) }))

async function submit(current: string, next: string, confirmation = next) {
  const onClose = vi.fn()
  render(<ChangePasswordForm email="taro@example.com" onClose={onClose} />)
  await userEvent.type(screen.getByLabelText('現在のパスワード'), current)
  await userEvent.type(screen.getByLabelText('新しいパスワード（8文字以上）'), next)
  await userEvent.type(screen.getByLabelText('新しいパスワード（確認）'), confirmation)
  await userEvent.click(screen.getByRole('button', { name: 'パスワードを変更' }))
  return onClose
}

describe('ChangePasswordForm', () => {
  beforeEach(() => {
    signInWithPassword.mockReset().mockResolvedValue({ error: null })
    updateUser.mockReset().mockResolvedValue({ error: null })
  })

  it('現在のパスワードを確かめてから変更する', async () => {
    const onClose = await submit('old-password', 'new-password')
    expect(signInWithPassword).toHaveBeenCalledWith({ email: 'taro@example.com', password: 'old-password' })
    expect(updateUser).toHaveBeenCalledWith({ password: 'new-password', current_password: 'old-password' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('現在のパスワードが違えば変更しない', async () => {
    signInWithPassword.mockResolvedValue({ error: { code: 'invalid_credentials', status: 400 } })
    const onClose = await submit('wrong', 'new-password')
    expect(await screen.findByText('現在のパスワードが正しくありません。')).toBeInTheDocument()
    expect(updateUser).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([
    ['短すぎる', 'short', 'short', 'パスワードは8文字以上で入力してください'],
    ['確認と一致しない', 'new-password', 'new-passwerd', '新しいパスワードが一致しません。'],
  ])('新しいパスワードが%sなら送信しない', async (_label, next, confirmation, message) => {
    await submit('old-password', next, confirmation)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(signInWithPassword).not.toHaveBeenCalled()
  })

  it('推測されやすいパスワードを拒否されたら理由を表示する', async () => {
    updateUser.mockResolvedValue({ error: { code: 'weak_password', status: 422 } })
    await submit('old-password', 'password1')
    expect(await screen.findByText('推測されやすいパスワードです。別のパスワードを入力してください。')).toBeInTheDocument()
  })
})
