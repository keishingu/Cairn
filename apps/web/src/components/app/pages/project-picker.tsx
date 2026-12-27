// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import React from 'react'
import type { ProjectDto } from '@/app/api/projects/route'
import { useT } from '@/components/locale-provider'
import { InlineError } from '../inline-error'
import { Icon, useFieldInputStyle } from '../primitives'

export type PickableProject = Pick<ProjectDto, 'id' | 'title' | 'startDate' | 'endDate' | 'statusColor' | 'archived'>

/** アーカイブ済みを除き、指定日に実施中のものを先頭に、残りは開始日の新しい順（日程なしは末尾）で並べる */
export function sortProjectsForDate<T extends PickableProject>(projects: T[], date: string): T[] {
  const covers = (p: T) => !!date && !!p.startDate && p.startDate <= date && date <= (p.endDate ?? p.startDate)
  return projects
    .filter(p => !p.archived)
    .sort((a, b) =>
      Number(covers(b)) - Number(covers(a))
      || (b.startDate ?? '').localeCompare(a.startDate ?? '')
      || a.title.localeCompare(b.title, 'ja'))
}

function formatPeriod({ startDate, endDate }: PickableProject): string {
  if (!startDate) return ''
  const fmt = (iso: string) => iso.split('-').map(Number).join('/')
  return endDate && endDate !== startDate ? `${fmt(startDate)}–${fmt(endDate)}` : fmt(startDate)
}

interface ProjectPickerProps {
  id: string
  projects: PickableProject[]
  /** この日に実施中のプロジェクトを候補の先頭に出す */
  date: string
  value: PickableProject | null
  onChange: (project: PickableProject | null) => void
  isLoading: boolean
  isError: boolean
  invalid: boolean
  disabled: boolean
}

/** プロジェクトを検索して1つ選ぶ。件数が多くても選べるよう、候補をフォーム内に並べる */
export const ProjectPicker = ({ id, projects, date, value, onChange, isLoading, isError, invalid, disabled }: ProjectPickerProps) => {
  const t = useT()
  const inputStyle = useFieldInputStyle()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [query, setQuery] = React.useState('')
  const [reopened, setReopened] = React.useState(false)

  React.useEffect(() => { if (reopened) inputRef.current?.focus() }, [reopened])

  const candidates = React.useMemo(() => sortProjectsForDate(projects, date), [projects, date])
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? candidates.filter(p => p.title.toLowerCase().includes(q)) : candidates
  }, [candidates, query])

  const dot = (project: PickableProject) => (
    <span style={{ width: 8, height: 8, borderRadius: '50%', background: project.statusColor ?? '#9CA3AF', flexShrink: 0 }} />
  )
  const ellipsis: React.CSSProperties = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

  if (value) {
    return (
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => { setQuery(''); setReopened(true); onChange(null) }}
        style={{ ...inputStyle(false), display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', textAlign: 'left' }}
      >
        {dot(value)}
        <span style={ellipsis}>{value.title}</span>
        <Icon name="chevDown" size={13} color="var(--text-3)" />
      </button>
    )
  }

  if (isError) return <InlineError>{t('Could not load projects')}</InlineError>

  return (
    <div>
      <input
        id={id}
        ref={inputRef}
        value={query}
        disabled={disabled}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          // 検索中の Enter でフォームを送信せず、絞り込んだ先頭を選ぶ
          event.preventDefault()
          if (query.trim() && filtered[0]) onChange(filtered[0])
        }}
        placeholder={t('Search projects…')}
        autoComplete="off"
        aria-invalid={invalid}
        style={inputStyle(invalid)}
      />
      <div style={{ marginTop: 6, maxHeight: 156, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 4 }}>
        {filtered.length === 0 ? (
          <div style={{ padding: '8px 10px', fontSize: 'var(--fs-sm)', color: 'var(--text-4)' }}>
            {isLoading ? t('Loading...') : t('No projects found')}
          </div>
        ) : filtered.map(project => (
          <button
            key={project.id}
            type="button"
            disabled={disabled}
            className="hover-bg"
            onClick={() => onChange(project)}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px',
              border: 'none', borderRadius: 6, background: 'transparent', color: 'var(--text)',
              fontFamily: 'inherit', fontSize: 'var(--fs-md)', textAlign: 'left', cursor: 'pointer',
            }}
          >
            {dot(project)}
            <span style={ellipsis}>{project.title}</span>
            <span style={{ flexShrink: 0, fontSize: 'var(--fs-xs)', color: 'var(--text-3)' }}>{formatPeriod(project)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
