'use client'

// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import React from 'react'
import { MAX_TAGS_PER_PROJECT } from '@cairn/shared'
import { useT } from '@/components/locale-provider'
import { useWorkspacePermissions } from '@/hooks/use-current-user'
import { useProjectTags } from '@/hooks/use-project-tags'
import { InlineError } from './inline-error'
import { PROFILE_ATTRIBUTE_COLOR_OPTIONS } from './profile-attribute-badges'
import { Icon } from './primitives'

/** 設定で登録したタグから複数選ぶ。選択はタグの ID で持つ */
export function ProjectTagPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string[]
  onChange: (tagIds: string[]) => void
  disabled?: boolean
}) {
  const t = useT()
  const { isAdmin } = useWorkspacePermissions()
  const { data: tags, isError, error } = useProjectTags()
  const hintStyle: React.CSSProperties = { fontSize: 'var(--fs-sm)', color: 'var(--text-4)' }

  if (isError) return <InlineError style={{ fontSize: 'var(--fs-sm)' }}>{error.message}</InlineError>
  if (!tags) return <div style={hintStyle}>{t('Loading...')}</div>
  if (tags.length === 0) {
    return (
      <div style={hintStyle}>
        {isAdmin
          ? t('No tags yet. Add them in Settings > Project tags.')
          : t('No tags yet. Ask an admin to add them.')}
      </div>
    )
  }

  const full = value.length >= MAX_TAGS_PER_PROJECT
  return (
    <div role="group" aria-label={t('Tags')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 160, overflow: 'auto' }}>
      {tags.map(tag => {
        const selected = value.includes(tag.id)
        const color = PROFILE_ATTRIBUTE_COLOR_OPTIONS.find(option => option.id === tag.color)!
        const blocked = disabled || (full && !selected)
        return (
          <button
            key={tag.id}
            type="button"
            aria-pressed={selected}
            disabled={blocked}
            onClick={() => onChange(selected ? value.filter(id => id !== tag.id) : [...value, tag.id])}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 10px', borderRadius: 999,
              border: `1px solid ${selected ? color.swatch : 'var(--border)'}`,
              background: selected ? color.background : 'var(--card)',
              color: selected ? color.text : 'var(--text-2)',
              fontSize: 'var(--fs-sm)', fontWeight: 600, fontFamily: 'inherit',
              cursor: blocked ? 'default' : 'pointer', opacity: blocked ? 0.5 : 1,
            }}
          >
            {selected
              ? <Icon name="check" size={10} strokeWidth={3}/>
              : <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: color.swatch }}/>}
            {tag.name}
          </button>
        )
      })}
    </div>
  )
}
