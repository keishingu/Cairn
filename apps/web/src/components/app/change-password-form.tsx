// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import React from 'react'
import { useT } from '@/components/locale-provider'
import { MIN_PASSWORD_LENGTH, type ChangePasswordResult } from '@/hooks/use-change-password'
import { InlineError } from './inline-error'

const FAILURE_MESSAGES: Record<Exclude<ChangePasswordResult, 'changed'>, string> = {
  wrong_current: 'Current password is incorrect.',
  same: 'Choose a password different from the current one.',
  weak: 'This password is too easy to guess. Choose another one.',
  rate_limited: 'Too many attempts. Wait a while and try again.',
  failed: 'Could not change the password. Please try again.',
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  height: 36,
  padding: '0 10px',
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'var(--card)',
  color: 'var(--text)',
  fontSize: 'var(--fs-md)',
  fontFamily: 'inherit',
}

export function ChangePasswordForm({
  email,
  busy,
  onSubmit,
  onClose,
}: {
  email: string
  busy: boolean
  /** 変更できたときの表示と後始末は呼び出し元が行う。失敗はこのフォームに表示する */
  onSubmit: (currentPassword: string, newPassword: string) => Promise<ChangePasswordResult>
  onClose: () => void
}) {
  const t = useT()
  const id = React.useId()
  const [current, setCurrent] = React.useState('')
  const [next, setNext] = React.useState('')
  const [confirmation, setConfirmation] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)

  const validation =
    next && next.length < MIN_PASSWORD_LENGTH
      ? { field: 'new', message: t('Password must be at least 8 characters.') }
      : confirmation && next !== confirmation
        ? { field: 'confirm', message: t('The new passwords do not match.') }
        : null
  const message = validation?.message ?? error
  const invalid = !current || !next || !confirmation || validation !== null

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (invalid) return
    setError(null)
    try {
      const result = await onSubmit(current, next)
      if (result !== 'changed') setError(t(FAILURE_MESSAGES[result]))
    } catch {
      setError(t(FAILURE_MESSAGES.failed))
    }
  }

  const fields = [
    { key: 'current', label: t('Current password'), value: current, set: setCurrent, autoComplete: 'current-password' },
    { key: 'new', label: t('New password (at least 8 characters)'), value: next, set: setNext, autoComplete: 'new-password' },
    { key: 'confirm', label: t('Confirm new password'), value: confirmation, set: setConfirmation, autoComplete: 'new-password' },
  ]

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      style={{ padding: '14px 16px', borderBottom: '1px solid var(--divider)', display: 'grid', gap: 12 }}
    >
      {/* パスワード管理ツールが、どのアカウントのパスワードかを判別するため */}
      <input type="email" value={email} autoComplete="username" readOnly hidden />
      {fields.map((field) => (
        <div key={field.key}>
          <label htmlFor={`${id}-${field.key}`} style={{ display: 'block', marginBottom: 4, fontSize: 'var(--fs-sm)', color: 'var(--text-2)' }}>
            {field.label}
          </label>
          <input
            id={`${id}-${field.key}`}
            type="password"
            required
            value={field.value}
            autoComplete={field.autoComplete}
            disabled={busy}
            aria-invalid={validation?.field === field.key || undefined}
            aria-describedby={validation?.field === field.key ? `${id}-error` : undefined}
            onChange={(event) => field.set(event.target.value)}
            style={inputStyle}
          />
        </div>
      ))}
      <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--text-3)', lineHeight: 1.5 }}>
        {t('Changing the password signs you out on all other devices and in the mobile app.')}
      </p>
      {message && <div id={`${id}-error`}><InlineError>{message}</InlineError></div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>{t('Cancel')}</button>
        <button type="submit" className="btn btn-primary" disabled={busy || invalid}>
          {busy ? t('Saving...') : t('Save')}
        </button>
      </div>
    </form>
  )
}
