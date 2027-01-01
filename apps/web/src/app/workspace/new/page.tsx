// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import React from 'react'
import { useRouter } from 'next/navigation'
import { WORKSPACE_COOKIE } from '@/lib/workspace-cookie'
import { useT } from '@/components/locale-provider'
import { serializePreferenceCookie } from '@cairn/shared'

export default function NewWorkspacePage() {
  const t = useT()
  const router = useRouter()
  const [workspaceName, setWorkspaceName] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!workspaceName.trim()) return
    setLoading(true)
    setError(null)

    const res = await fetch('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceName: workspaceName.trim() }),
    })

    const body = await res.json().catch(() => ({})) as { ok?: boolean; workspaceId?: string; error?: string }

    if (!res.ok) {
      setError(body.error ?? t('Could not create the workspace.'))
      setLoading(false)
      return
    }

    if (body.workspaceId) {
      document.cookie = serializePreferenceCookie(WORKSPACE_COOKIE, body.workspaceId)
    }
    // キャッシュをすべて破棄するためフルリロード
    window.location.href = '/chats'
  }

  return (
    <div className="app app-root" style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--bg)',
      padding: '24px 16px',
    }}>
      <div style={{ width: '100%', maxWidth: 440 }}>
        <div style={{ textAlign: 'center', marginBottom: 32 }}>
          <div style={{ fontSize: 'var(--fs-4xl)', fontWeight: 600, color: 'var(--text)', letterSpacing: '-0.02em', marginBottom: 8 }}>
            Cairn
          </div>
          <div style={{ fontSize: 'var(--fs-2xl)', fontWeight: 600, color: 'var(--text)', marginBottom: 8 }}>{t('Create a new workspace')}</div>
          <div style={{ fontSize: 'var(--fs-lg)', color: 'var(--text-3)' }}>{t('Create a workspace for another team or purpose.')}</div>
        </div>

        <div style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
          borderRadius: 16,
          padding: '28px 28px 24px',
          boxShadow: 'var(--shadow-sm)',
        }}>
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text-2)' }}>{t('Workspace name')}</label>
              <input
                type="text"
                value={workspaceName}
                onChange={e => setWorkspaceName(e.target.value)}
                required
                autoFocus
                placeholder={t('e.g. Product team')}
                maxLength={100}
                style={{
                  padding: '9px 12px',
                  border: '1px solid var(--border-2)',
                  borderRadius: 8,
                  fontSize: 'var(--fs-lg)',
                  color: 'var(--text)',
                  background: 'var(--bg)',
                  outline: 'none',
                  fontFamily: 'inherit',
                }}
              />
            </div>

            {error && (
              <div style={{
                padding: '8px 12px', borderRadius: 8,
                background: 'var(--red-soft)', border: '1px solid var(--red)',
                color: 'var(--red-text)', fontSize: 'var(--fs-md)',
              }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !workspaceName.trim()}
              className="btn btn-primary btn-lg"
              style={{ marginTop: 4 }}
            >
              {loading ? t('Creating...') : t('Create workspace')}
            </button>
          </form>
        </div>

        <button
          type="button"
          onClick={() => router.back()}
          className="btn btn-lg btn-block" style={{ marginTop: 16 }}
        >{t('Cancel')}</button>
      </div>
    </div>
  )
}
