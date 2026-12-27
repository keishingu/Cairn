'use client'

// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import React from 'react'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type { ProfileAttributeColor, ProfileAttributeDto } from '@cairn/shared'
import { useT } from '@/components/locale-provider'
import { useWorkspacePermissions } from '@/hooks/use-current-user'
import { ConfirmDialog } from './confirm-dialog'
import { RowActionMenu } from './row-action-menu'
import {
  PROFILE_ATTRIBUTE_COLOR_OPTIONS,
  ProfileAttributeBadges,
} from './profile-attribute-badges'

type LabelInput = { name: string; color: ProfileAttributeColor }

/** ワークスペース共通の「名前 + 色」のラベル（プロフィール属性・プロジェクトタグ）を管理する設定画面の差分 */
export interface LabelSettingsConfig {
  /** 入力欄の id / name に使う接頭辞 */
  fieldId: string
  /** 文言はすべて翻訳キー */
  copy: {
    title: string
    description: string
    add: string
    list: string
    name: string
    placeholder: string
    empty: string
    adminOnly: string
    deleteTitle: string
    /** {name} を含む */
    deleteMessage: string
  }
  useLabels: () => UseQueryResult<ProfileAttributeDto[]>
  useCreate: () => UseMutationResult<void, Error, LabelInput>
  useUpdate: (id: string) => UseMutationResult<void, Error, LabelInput>
  useDelete: (id: string) => UseMutationResult<void, Error, void>
}

function ColorPicker({
  value,
  onChange,
}: {
  value: ProfileAttributeColor
  onChange: (value: ProfileAttributeColor) => void
}) {
  const t = useT()
  return (
    <div role="group" aria-label={t('Label color')} style={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
      {PROFILE_ATTRIBUTE_COLOR_OPTIONS.map(option => (
        <button
          key={option.id}
          type="button"
          className="btn btn-ghost"
          aria-label={t(option.label)}
          aria-pressed={value === option.id}
          title={t(option.label)}
          onClick={() => onChange(option.id)}
          style={{
            width: 40,
            height: 40,
            padding: 8,
            border: 'none',
            borderRadius: 8,
            background: value === option.id ? option.background : 'transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 20,
              height: 20,
              borderRadius: 6,
              background: option.swatch,
              boxShadow: value === option.id ? `0 0 0 2px var(--card), 0 0 0 4px ${option.swatch}` : 'none',
            }}
          />
        </button>
      ))}
    </div>
  )
}

function LabelRow({
  config,
  label,
  canManage,
}: {
  config: LabelSettingsConfig
  label: ProfileAttributeDto
  canManage: boolean
}) {
  const t = useT()
  const [editing, setEditing] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const [name, setName] = React.useState(label.name)
  const [color, setColor] = React.useState(label.color)

  React.useEffect(() => {
    setName(label.name)
    setColor(label.color)
  }, [label.name, label.color])

  const update = config.useUpdate(label.id)
  const remove = config.useDelete(label.id)

  const handleCancelEditing = () => {
    setName(label.name)
    setColor(label.color)
    setEditing(false)
    update.reset()
  }
  const handleUpdate = () => {
    update.mutate({ name: name.trim(), color }, {
      onSuccess: () => {
        setEditing(false)
      },
    })
  }

  if (editing) {
    return (
      <div style={{ padding: 16, background: 'var(--card-2)' }}>
        <label htmlFor={`${config.fieldId}-${label.id}`} style={{ display: 'block', marginBottom: 6, fontSize: 'var(--fs-sm)', fontWeight: 600 }}>
          {t(config.copy.name)}
        </label>
        <input
          id={`${config.fieldId}-${label.id}`}
          name={`${config.fieldId}-name`}
          autoComplete="off"
          className="form-control"
          value={name}
          maxLength={20}
          aria-invalid={update.isError}
          onChange={event => setName(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && name.trim()) handleUpdate()
            if (event.key === 'Escape') handleCancelEditing()
          }}
          style={{ width: '100%', marginBottom: 8 }}
        />
        <ColorPicker value={color} onChange={setColor} />
        {update.error && <p role="alert" style={{ margin: '6px 0 0', color: 'var(--red-text)', fontSize: 'var(--fs-sm)' }}>{update.error.message}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button type="button" className="btn" onClick={handleCancelEditing}>
            {t('Cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!name.trim() || update.isPending} onClick={handleUpdate}>
            {update.isPending ? t('Saving...') : t('Save')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={{ minHeight: 56, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 12 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <ProfileAttributeBadges attributes={[label]} />
      </div>
      {canManage && (
        <RowActionMenu actions={[
          { icon: 'edit', label: 'Edit', onSelect: () => { setName(label.name); setColor(label.color); update.reset(); setEditing(true) } },
          { icon: 'trash', label: 'Delete', danger: true, onSelect: () => setConfirmDelete(true) },
        ]} />
      )}
      <ConfirmDialog
        open={confirmDelete}
        title={t(config.copy.deleteTitle)}
        message={t(config.copy.deleteMessage, { name: label.name })}
        onConfirm={() => remove.mutateAsync()}
        onClose={() => setConfirmDelete(false)}
      />
    </div>
  )
}

export function LabelSettings({ config }: { config: LabelSettingsConfig }) {
  const t = useT()
  const { isAdmin } = useWorkspacePermissions()
  const { data: labels = [], isLoading, error } = config.useLabels()
  const [adding, setAdding] = React.useState(false)
  const [name, setName] = React.useState('')
  const [color, setColor] = React.useState<ProfileAttributeColor>('slate')
  const create = config.useCreate()
  const cancelAdding = () => {
    setName('')
    setColor('slate')
    setAdding(false)
    create.reset()
  }

  const handleCreate = () => {
    create.mutate({ name: name.trim(), color }, {
      onSuccess: () => {
        setName('')
        setColor('slate')
        setAdding(false)
      },
    })
  }

  return (
    <div style={{ maxWidth: 780 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, marginBottom: 24 }}>
        <div style={{ flex: 1 }}>
          <h1 className="page-title">{t(config.copy.title)}</h1>
          <p style={{ margin: 0, color: 'var(--text-3)', fontSize: 'var(--fs-md)', lineHeight: 1.6 }}>
            {t(config.copy.description)}
          </p>
        </div>
        {isAdmin && !adding && (
          <button type="button" className="btn btn-primary" onClick={() => { create.reset(); setAdding(true) }} style={{ flexShrink: 0 }}>
            {t(config.copy.add)}
          </button>
        )}
      </div>

      <section>
        <h2 style={{ margin: '0 0 10px', fontSize: 'var(--fs-lg)', fontWeight: 600 }}>{t(config.copy.list)}</h2>
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {adding && (
            <div style={{ padding: 16, background: 'var(--card-2)', borderBottom: labels.length > 0 ? '1px solid var(--divider)' : 'none' }}>
              <label htmlFor={`new-${config.fieldId}`} style={{ display: 'block', marginBottom: 6, fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{t(config.copy.name)}</label>
              <input
                id={`new-${config.fieldId}`}
                name={`new-${config.fieldId}-name`}
                autoComplete="off"
                className="form-control"
                placeholder={t(config.copy.placeholder)}
                value={name}
                maxLength={20}
                aria-invalid={create.isError}
                onChange={event => setName(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && name.trim()) handleCreate()
                  if (event.key === 'Escape') cancelAdding()
                }}
                style={{ width: '100%', marginBottom: 8 }}
              />
              <ColorPicker value={color} onChange={setColor} />
              {create.error && <p role="alert" style={{ margin: '6px 0 0', color: 'var(--red-text)', fontSize: 'var(--fs-sm)' }}>{create.error.message}</p>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                <button type="button" className="btn" onClick={cancelAdding}>{t('Cancel')}</button>
                <button type="button" className="btn btn-primary" disabled={!name.trim() || create.isPending} onClick={handleCreate}>
                  {create.isPending ? t('Adding...') : t('Add')}
                </button>
              </div>
            </div>
          )}
          {isLoading ? (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-4)', fontSize: 'var(--fs-md)' }}>{t('Loading...')}</div>
          ) : error ? (
            <div role="alert" style={{ padding: 20, color: 'var(--red-text)', fontSize: 'var(--fs-md)' }}>{error.message}</div>
          ) : labels.length === 0 && !adding ? (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-4)', fontSize: 'var(--fs-md)' }}>{t(config.copy.empty)}</div>
          ) : labels.map((label, index) => (
            <div key={label.id} style={{ borderBottom: index < labels.length - 1 ? '1px solid var(--divider)' : 'none' }}>
              <LabelRow config={config} label={label} canManage={isAdmin} />
            </div>
          ))}
        </div>
        {!isAdmin && <p style={{ margin: '10px 0 0', color: 'var(--text-4)', fontSize: 'var(--fs-sm)' }}>{t(config.copy.adminOnly)}</p>}
      </section>
    </div>
  )
}
