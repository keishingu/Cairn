// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChangePasswordForm } from './change-password-form'

const onSubmit = vi.fn()

async function submit(current: string, next: string, confirmation = next) {
  render(<ChangePasswordForm email="taro@example.com" busy={false} onSubmit={onSubmit} onClose={vi.fn()} />)
  await userEvent.type(screen.getByLabelText('現在のパスワード'), current)
  await userEvent.type(screen.getByLabelText('新しいパスワード（8文字以上）'), next)
  await userEvent.type(screen.getByLabelText('新しいパスワード（確認）'), confirmation)
  await userEvent.click(screen.getByRole('button', { name: '保存' }))
}

describe('ChangePasswordForm', () => {
  beforeEach(() => {
    onSubmit.mockReset().mockResolvedValue('changed')
  })

  it('現在のパスワードと新しいパスワードを渡す', async () => {
    await submit('old-password', 'new-password')
    expect(onSubmit).toHaveBeenCalledWith('old-password', 'new-password')
  })

  it.each([
    ['短すぎる', 'short', 'short', 'パスワードは8文字以上で入力してください', '新しいパスワード（8文字以上）'],
    ['確認と一致しない', 'new-password', 'new-passwerd', '新しいパスワードが一致しません。', '新しいパスワード（確認）'],
  ])('新しいパスワードが%sなら理由を表示し、保存できない', async (_label, next, confirmation, message, field) => {
    await submit('old-password', next, confirmation)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(screen.getByLabelText(field)).toBeInvalid()
    expect(screen.getByLabelText(field)).toHaveAccessibleDescription(message)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it.each([
    ['wrong_current', '現在のパスワードが正しくありません。'],
    ['weak', '推測されやすいパスワードです。別のパスワードを入力してください。'],
  ])('%s で失敗したら理由を表示する', async (result, message) => {
    onSubmit.mockResolvedValue(result)
    await submit('old-password', 'new-password')
    expect(await screen.findByText(message)).toBeInTheDocument()
  })
})
