// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import React from 'react'
import { createPortal } from 'react-dom'
import { useT } from '@/components/locale-provider'
import { Icon } from '../primitives'

const VIEWPORT_MARGIN = 8
const MIN_WIDTH = 260
const MAX_HEIGHT = 420

export interface DayEventItem {
  key: string
  kind: 'project' | 'milestone' | 'gcal'
  label: string
  color: string
  /** 複数日にまたがる予定の期間。1日だけなら空文字 */
  period: string
  completed?: boolean
  /** Google カレンダーの予定を開くリンク */
  href?: string | null
  onClick?: () => void
}

export interface DayEventsPopoverProps {
  title: string
  items: DayEventItem[]
  /** 重ねて表示する日付セルの画面上の位置 */
  anchorRect: { left: number; top: number; width: number }
  portalHost: HTMLElement
  onClose: () => void
}

/** 月表示の「他 N 件」から開く、その日の全予定の一覧 */
export const DayEventsPopover = ({ title, items, anchorRect, portalHost, onClose }: DayEventsPopoverProps) => {
  const t = useT()
  const ref = React.useRef<HTMLDivElement>(null)
  const [top, setTop] = React.useState(anchorRect.top)

  const width = Math.min(Math.max(MIN_WIDTH, anchorRect.width), window.innerWidth - VIEWPORT_MARGIN * 2)
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(anchorRect.left + (anchorRect.width - width) / 2, window.innerWidth - width - VIEWPORT_MARGIN),
  )

  React.useLayoutEffect(() => {
    const height = ref.current?.offsetHeight ?? 0
    setTop(Math.max(VIEWPORT_MARGIN, Math.min(anchorRect.top, window.innerHeight - height - VIEWPORT_MARGIN)))
  }, [anchorRect, items.length])

  React.useEffect(() => { ref.current?.focus() }, [])

  React.useEffect(() => {
    // 背後の詳細パネルなどが同じ Esc で閉じないよう、window の capture で止める
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    // 画面サイズが変わるとセルの位置も「他 N 件」の有無も変わるため閉じる
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  return createPortal(
    <>
      {/* 外側クリックで閉じるだけにし、背後の日付セルの新規作成を誤って開かない */}
      <div
        data-testid="day-events-backdrop"
        onClick={onClose}
        style={{ position: 'fixed', inset: 0, zIndex: 'var(--z-dropdown-backdrop)' }}
      />
      <div
        ref={ref}
        role="dialog"
        aria-label={title}
        tabIndex={-1}
        onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onClose()
        }}
        style={{
          position: 'fixed', left, top, width, boxSizing: 'border-box',
          maxHeight: `min(${MAX_HEIGHT}px, calc(100vh - ${VIEWPORT_MARGIN * 2}px))`,
          display: 'flex', flexDirection: 'column',
          background: 'var(--card)', border: '1px solid var(--border)',
          borderRadius: 10, boxShadow: 'var(--shadow-lg)',
          zIndex: 'var(--z-dropdown)', outline: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 8px 6px 12px', flexShrink: 0 }}>
          <span style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text)' }}>{title}</span>
          <button type="button" className="icon-btn icon-btn-sm" aria-label={t('Close')} onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '2px 8px 10px', overflowY: 'auto', minHeight: 0 }}>
          {items.map(item => <DayEventRow key={item.key} item={item} />)}
        </div>
      </div>
    </>,
    portalHost,
  )
}

const DayEventRow = ({ item }: { item: DayEventItem }) => {
  const t = useT()
  const isMilestone = item.kind === 'milestone'
  const isGcal = item.kind === 'gcal'
  const color = item.completed ? 'var(--text-4)' : item.color
  const style: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 6,
    width: '100%', minHeight: 26, flexShrink: 0, boxSizing: 'border-box',
    padding: isMilestone ? '0 4px' : '0 7px',
    border: 'none', borderRadius: 5,
    borderLeft: isMilestone ? 'none' : `3px ${isGcal ? 'dashed' : 'solid'} ${item.color}`,
    background: isMilestone ? 'transparent' : item.color + (isGcal ? '15' : '18'),
    color, textAlign: 'left', textDecoration: 'none',
    fontFamily: 'inherit', fontSize: 'var(--fs-xs)', fontWeight: isGcal ? 500 : 600,
    opacity: item.completed ? 0.65 : 1,
  }
  const content = (
    <>
      {isMilestone && <span style={{ width: 7, height: 7, borderRadius: '50%', background: color, flexShrink: 0 }} />}
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
      {item.period && <span style={{ flexShrink: 0, fontWeight: 500, color: 'var(--text-3)' }}>{item.period}</span>}
    </>
  )

  if (item.href) {
    return (
      <a href={item.href} target="_blank" rel="noopener noreferrer" style={style} title={t('Open {title} in Google Calendar', { title: item.label })}>
        {content}
      </a>
    )
  }
  if (item.onClick) {
    return <button type="button" onClick={item.onClick} style={{ ...style, cursor: 'pointer' }} title={item.label}>{content}</button>
  }
  return <div style={style} title={item.label}>{content}</div>
}
