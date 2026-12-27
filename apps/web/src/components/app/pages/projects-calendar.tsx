'use client'

import React from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Icon, StatusChip, portalHostFor } from '../primitives'
import { CreateProjectSheet } from '../mobile/create-project-sheet'
import { PageToolbar, SegmentedControl, ScopeToggle } from './page-toolbar'
import { useProjectsScope, filterProjectsByScope } from '@/hooks/use-projects-scope'
import { CreateProjectModal } from './create-project-modal'
import { FilterPopover } from './filter-popover'
import { CreateMilestoneOnDateModal } from './create-milestone-modal'
import type { CreateDraft, CreateKind } from './create-kind-switch'
import { WORKSPACE_MILESTONES_QUERY_KEY } from '@/hooks/use-project-milestones'
import { toast } from '@/lib/toast'
import { DayEventsPopover, type DayEventItem } from './day-events-popover'
import { useCurrentUser, useWorkspacePermissions } from '@/hooks/use-current-user'
import { readStoredCalendarWeekStart, writeStoredCalendarWeekStart } from '@/lib/calendar-week-start'
import { useMonthSwipeNavigation, useMonthWheelNavigation } from '@/lib/use-month-navigation'
import { isCalendarWeekStart, type CalendarWeekStart } from '@cairn/shared'
import { useProjectLabel } from '@/lib/use-workspace-settings'
import { STORAGE_KEYS } from '@/lib/storage-keys'
import { useCommand } from '@/lib/command-registry'
import type { ProjectDto } from '@/app/api/projects/route'
import type { ProjectStatusDto } from '@/app/api/projects/statuses/route'
import type { GcalEventDto } from '@/app/api/calendar/google/events/route'
import type { GcalStatusDto } from '@/app/api/calendar/google/status/route'
import type { WorkspaceMilestoneDto } from '@/app/api/milestones/route'
import { MobileHeader } from '@/components/app/mobile/header'
import { chatQueryKeys } from '@/lib/chat/client'
import { fetchWithAuth } from '@/lib/fetch-with-auth'
import { useT } from '@/components/locale-provider'

// ─── Date helpers ──────────────────────────────────────────────────

type Translate = (message: string, values?: Record<string, string | number>) => string

const WEEKDAY_KEYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const UNNAMED_CALENDAR = '（名称なし）'

/** 週の左端を 0 とした列。Date#getDay は日曜が 0。 */
export function weekdayColumn(date: Date, weekStartsOn: CalendarWeekStart): number {
  const sundayBased = date.getDay()
  return weekStartsOn === 'monday' ? (sundayBased + 6) % 7 : sundayBased
}

export function weekdayLabels(weekStartsOn: CalendarWeekStart): string[] {
  return weekStartsOn === 'monday'
    ? [...WEEKDAY_KEYS.slice(1), WEEKDAY_KEYS[0]]
    : [...WEEKDAY_KEYS]
}

function columnWeekday(column: number, weekStartsOn: CalendarWeekStart): number {
  return weekStartsOn === 'monday' ? (column + 1) % 7 : column
}

function weekdayColor(dow: number, neutral: string): string {
  if (dow === 0) return 'var(--red)'
  if (dow === 6) return 'var(--blue)'
  return neutral
}

function getCalendarStart(year: number, month: number, weekStartsOn: CalendarWeekStart = 'sunday'): Date {
  const d = new Date(year, month, 1)
  d.setDate(d.getDate() - weekdayColumn(d, weekStartsOn))
  return d
}

function daysBetween(a: Date, b: Date): number {
  const aUTC = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  const bUTC = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  return Math.round((bUTC - aUTC) / 86400000)
}

function formatYM(year: number, month: number, t: Translate): string {
  return t('{year}/{month}', { year, month: month + 1 })
}

function parseLocalDate(s: string): Date {
  const p = s.split('-')
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]))
}

function getWeekStart(d: Date, weekStartsOn: CalendarWeekStart = 'sunday'): Date {
  const result = new Date(d)
  result.setDate(d.getDate() - weekdayColumn(d, weekStartsOn))
  result.setHours(0, 0, 0, 0)
  return result
}

function formatWeekRange(start: Date, t: Translate): string {
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  const m1 = start.getMonth() + 1
  const m2 = end.getMonth() + 1
  if (m1 === m2) return t('{month}/{start}–{end}', { month: m1, start: start.getDate(), end: end.getDate() })
  return `${m1}/${start.getDate()}–${m2}/${end.getDate()}`
}

// ─── Calendar cell data ────────────────────────────────────────────

interface CalCell {
  date: number
  fullDate: Date
  isOther: boolean
  isToday: boolean
}

function buildCells(year: number, month: number, weekStartsOn: CalendarWeekStart = 'sunday'): CalCell[][] {
  const today = new Date()
  const calStart = getCalendarStart(year, month, weekStartsOn)
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => {
      const d = new Date(calStart)
      d.setDate(d.getDate() + week * 7 + day)
      return {
        date: d.getDate(),
        fullDate: new Date(d),
        isOther: d.getMonth() !== month,
        isToday: d.toDateString() === today.toDateString(),
      }
    }),
  )
}

// ─── Calendar event data ───────────────────────────────────────────

interface CalEvent {
  project: ProjectDto
  week: number
  day: number
  span: number
  row: number
}

interface GcalDisplayEvent {
  id: string
  title: string
  color: string
  htmlLink: string | null
  startDate: string
  endDate: string
  week: number
  day: number
  span: number
  row: number
}

interface MilestoneDisplayEvent {
  milestone: WorkspaceMilestoneDto
  project: ProjectDto | null
  week: number
  day: number
  span: number
  row: number
}

export function buildGcalEvents(
  events: GcalEventDto[],
  year: number,
  month: number,
  weekStartsOn: CalendarWeekStart = 'sunday',
): GcalDisplayEvent[] {
  const calStart = getCalendarStart(year, month, weekStartsOn)
  const calEnd = new Date(calStart)
  calEnd.setDate(calEnd.getDate() + 41)

  const raw: Omit<GcalDisplayEvent, 'row'>[] = []

  for (const ev of events) {
    const start = parseLocalDate(ev.startDate)
    const end = parseLocalDate(ev.endDate)

    if (end < calStart || start > calEnd) continue

    const visStart = start < calStart ? new Date(calStart) : start
    const visEnd = end > calEnd ? new Date(calEnd) : end

    let cur = new Date(visStart)
    while (cur <= visEnd) {
      const week = Math.floor(daysBetween(calStart, cur) / 7)
      const day = weekdayColumn(cur, weekStartsOn)
      const weekEnd = new Date(cur)
      weekEnd.setDate(weekEnd.getDate() + (6 - day))
      const segEnd = weekEnd < visEnd ? weekEnd : visEnd
      const span = daysBetween(cur, segEnd) + 1
      raw.push({ id: ev.id, title: ev.title, color: ev.calendarColor ?? '#4285F4', htmlLink: ev.htmlLink, startDate: ev.startDate, endDate: ev.endDate, week, day, span })
      cur = new Date(segEnd)
      cur.setDate(cur.getDate() + 1)
    }
  }

  const result: GcalDisplayEvent[] = []
  for (let w = 0; w < 6; w++) {
    const weekEvents = raw.filter(e => e.week === w).sort((a, b) => a.day - b.day)
    const occupiedUntil: number[] = []
    for (const e of weekEvents) {
      let row = 0
      while ((occupiedUntil[row] ?? -1) >= e.day) row++
      occupiedUntil[row] = e.day + e.span - 1
      result.push({ ...e, row })
    }
  }
  return result
}

function buildEvents(
  projects: ProjectDto[],
  year: number,
  month: number,
  weekStartsOn: CalendarWeekStart = 'sunday',
): CalEvent[] {
  const calStart = getCalendarStart(year, month, weekStartsOn)
  const calEnd = new Date(calStart)
  calEnd.setDate(calEnd.getDate() + 41)

  const raw: Omit<CalEvent, 'row'>[] = []

  for (const project of projects) {
    if (!project.startDate) continue

    const start = parseLocalDate(project.startDate)
    const end = project.endDate ? parseLocalDate(project.endDate) : new Date(start)

    if (end < calStart || start > calEnd) continue

    const visStart = start < calStart ? new Date(calStart) : start
    const visEnd = end > calEnd ? new Date(calEnd) : end

    let cur = new Date(visStart)
    while (cur <= visEnd) {
      const week = Math.floor(daysBetween(calStart, cur) / 7)
      const day = weekdayColumn(cur, weekStartsOn)
      const weekEnd = new Date(cur)
      weekEnd.setDate(weekEnd.getDate() + (6 - day))
      const segEnd = weekEnd < visEnd ? weekEnd : visEnd
      const span = daysBetween(cur, segEnd) + 1
      raw.push({ project, week, day, span })
      cur = new Date(segEnd)
      cur.setDate(cur.getDate() + 1)
    }
  }

  const result: CalEvent[] = []
  for (let w = 0; w < 6; w++) {
    const weekEvents = raw.filter(e => e.week === w).sort((a, b) => a.day - b.day)
    const occupiedUntil: number[] = []
    for (const e of weekEvents) {
      let row = 0
      while ((occupiedUntil[row] ?? -1) >= e.day) row++
      occupiedUntil[row] = e.day + e.span - 1
      result.push({ ...e, row })
    }
  }
  return result
}

/**
 * マイルストーンの「点」。開始日があれば（開始日, 開始時刻）、なければ（終了日, 終了時刻）。
 * 月表示・タイムライン・日リストはこの1日だけに置く（Google カレンダー同様）。
 */
function getMilestonePoint(milestone: Pick<WorkspaceMilestoneDto, 'startDate' | 'endDate' | 'startTime' | 'endTime'>): { date: string; time: string | null; isEnd: boolean } | null {
  if (milestone.startDate) return { date: milestone.startDate, time: milestone.startTime, isEnd: false }
  if (milestone.endDate) return { date: milestone.endDate, time: milestone.endTime, isEnd: true }
  return null
}

/** 点の日だけを start=end の範囲として返す（月表示・タイムライン・日リスト用） */
function getMilestonePointRange(milestone: WorkspaceMilestoneDto): { start: Date; end: Date } | null {
  const point = getMilestonePoint(milestone)
  if (!point) return null
  const date = parseLocalDate(point.date)
  return { start: date, end: new Date(date) }
}

/** 週表示用。開始日〜終了日の全期間（逆転していれば入れ替える） */
function getMilestoneRange(milestone: WorkspaceMilestoneDto): { start: Date; end: Date } | null {
  if (!milestone.startDate && !milestone.endDate) return null
  const start = parseLocalDate(milestone.startDate ?? milestone.endDate!)
  const end = parseLocalDate(milestone.endDate ?? milestone.startDate!)
  return start <= end ? { start, end } : { start: end, end: start }
}

export function buildMilestoneEvents(
  milestones: WorkspaceMilestoneDto[],
  projectMap: Map<string, ProjectDto>,
  year: number,
  month: number,
  weekStartsOn: CalendarWeekStart = 'sunday',
): MilestoneDisplayEvent[] {
  const calStart = getCalendarStart(year, month, weekStartsOn)
  const calEnd = new Date(calStart)
  calEnd.setDate(calEnd.getDate() + 41)

  const raw: Omit<MilestoneDisplayEvent, 'row'>[] = []

  for (const milestone of milestones) {
    const range = getMilestonePointRange(milestone)
    if (!range) continue
    if (range.end < calStart || range.start > calEnd) continue

    const visStart = range.start < calStart ? new Date(calStart) : range.start
    const visEnd = range.end > calEnd ? new Date(calEnd) : range.end

    let cur = new Date(visStart)
    while (cur <= visEnd) {
      const week = Math.floor(daysBetween(calStart, cur) / 7)
      const day = weekdayColumn(cur, weekStartsOn)
      const weekEnd = new Date(cur)
      weekEnd.setDate(weekEnd.getDate() + (6 - day))
      const segEnd = weekEnd < visEnd ? weekEnd : visEnd
      const span = daysBetween(cur, segEnd) + 1
      raw.push({ milestone, project: projectMap.get(milestone.projectId) ?? null, week, day, span })
      cur = new Date(segEnd)
      cur.setDate(cur.getDate() + 1)
    }
  }

  const result: MilestoneDisplayEvent[] = []
  for (let w = 0; w < 6; w++) {
    const weekEvents = raw.filter(e => e.week === w).sort((a, b) => a.day - b.day)
    const occupiedUntil: number[] = []
    for (const e of weekEvents) {
      let row = 0
      while ((occupiedUntil[row] ?? -1) >= e.day) row++
      occupiedUntil[row] = e.day + e.span - 1
      result.push({ ...e, row })
    }
  }
  return result
}

function buildWeekEvents(projects: ProjectDto[], weekStart: Date): CalEvent[] {
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)

  const raw: Omit<CalEvent, 'row'>[] = []

  for (const project of projects) {
    if (!project.startDate) continue

    const start = parseLocalDate(project.startDate)
    const end = project.endDate ? parseLocalDate(project.endDate) : new Date(start)

    if (end < weekStart || start > weekEnd) continue

    const visStart = start < weekStart ? new Date(weekStart) : start
    const visEnd = end > weekEnd ? new Date(weekEnd) : end
    const day = daysBetween(weekStart, visStart)
    const span = daysBetween(visStart, visEnd) + 1
    raw.push({ project, week: 0, day, span })
  }

  const result: CalEvent[] = []
  const sorted = raw.sort((a, b) => a.day - b.day)
  const occupiedUntil: number[] = []
  for (const e of sorted) {
    let row = 0
    while ((occupiedUntil[row] ?? -1) >= e.day) row++
    occupiedUntil[row] = e.day + e.span - 1
    result.push({ ...e, row })
  }
  return result
}

export function buildGcalWeekEvents(events: GcalEventDto[], weekStart: Date): GcalDisplayEvent[] {
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)

  const raw: Omit<GcalDisplayEvent, 'row'>[] = []

  for (const ev of events) {
    const start = parseLocalDate(ev.startDate)
    const end = parseLocalDate(ev.endDate)

    if (end < weekStart || start > weekEnd) continue

    const visStart = start < weekStart ? new Date(weekStart) : start
    const visEnd = end > weekEnd ? new Date(weekEnd) : end
    const day = daysBetween(weekStart, visStart)
    const span = daysBetween(visStart, visEnd) + 1
    raw.push({ id: ev.id, title: ev.title, color: ev.calendarColor ?? '#4285F4', htmlLink: ev.htmlLink, startDate: ev.startDate, endDate: ev.endDate, week: 0, day, span })
  }

  const result: GcalDisplayEvent[] = []
  const sorted = raw.sort((a, b) => a.day - b.day)
  const occupiedUntil: number[] = []
  for (const e of sorted) {
    let row = 0
    while ((occupiedUntil[row] ?? -1) >= e.day) row++
    occupiedUntil[row] = e.day + e.span - 1
    result.push({ ...e, row })
  }
  return result
}

export function buildMilestoneWeekEvents(
  milestones: WorkspaceMilestoneDto[],
  projectMap: Map<string, ProjectDto>,
  weekStart: Date,
): MilestoneDisplayEvent[] {
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)

  const raw: Omit<MilestoneDisplayEvent, 'row' | 'week'>[] = []

  for (const milestone of milestones) {
    const range = getMilestoneRange(milestone)
    if (!range) continue
    if (range.end < weekStart || range.start > weekEnd) continue

    const visStart = range.start < weekStart ? new Date(weekStart) : range.start
    const visEnd = range.end > weekEnd ? new Date(weekEnd) : range.end
    const day = daysBetween(weekStart, visStart)
    const span = daysBetween(visStart, visEnd) + 1
    raw.push({ milestone, project: projectMap.get(milestone.projectId) ?? null, day, span })
  }

  const result: MilestoneDisplayEvent[] = []
  const sorted = raw.sort((a, b) => a.day - b.day)
  const occupiedUntil: number[] = []
  for (const e of sorted) {
    let row = 0
    while ((occupiedUntil[row] ?? -1) >= e.day) row++
    occupiedUntil[row] = e.day + e.span - 1
    result.push({ ...e, week: 0, row })
  }
  return result
}

interface GcalTimedEvent {
  id: string
  title: string
  color: string
  htmlLink: string | null
  day: number
  startMin: number
  endMin: number
  col: number
  cols: number
}

const MIN_TIMED_EVENT_MINUTES = 30

/** 時刻指定のGoogleカレンダーイベントを、週グリッド上の位置（曜日・分・列）に変換する */
export function buildGcalTimedEvents(events: GcalEventDto[], weekStart: Date): GcalTimedEvent[] {
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)

  const raw: Omit<GcalTimedEvent, 'col' | 'cols'>[] = []

  for (const ev of events) {
    if (ev.isAllDay || !ev.startTime) continue
    const start = parseLocalDate(ev.startDate)
    if (start < weekStart || start > weekEnd) continue

    const day = daysBetween(weekStart, start)
    const [sh, sm] = ev.startTime.split(':').map(Number)
    const startMin = (sh ?? 0) * 60 + (sm ?? 0)

    let endMin = startMin + MIN_TIMED_EVENT_MINUTES
    if (ev.endTime) {
      if (ev.endDate !== ev.startDate) {
        endMin = 24 * 60
      } else {
        const [eh, em] = ev.endTime.split(':').map(Number)
        endMin = (eh ?? 0) * 60 + (em ?? 0)
        if (endMin <= startMin) endMin = startMin + MIN_TIMED_EVENT_MINUTES
      }
    }

    raw.push({ id: ev.id, title: ev.title, color: ev.calendarColor ?? '#4285F4', htmlLink: ev.htmlLink, day, startMin, endMin })
  }

  const result: GcalTimedEvent[] = []
  for (let d = 0; d < 7; d++) {
    const dayEvents = raw.filter(e => e.day === d).sort((a, b) => a.startMin - b.startMin)
    const colEndMin: number[] = []
    const assigned = dayEvents.map(e => {
      let col = 0
      while ((colEndMin[col] ?? -1) > e.startMin) col++
      colEndMin[col] = e.endMin
      return { ...e, col }
    })
    const cols = colEndMin.length
    for (const e of assigned) result.push({ ...e, cols })
  }
  return result
}

function getDateProjects(projects: ProjectDto[], d: Date): ProjectDto[] {
  const ms = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  return projects.filter(p => {
    if (!p.startDate) return false
    const start = parseLocalDate(p.startDate)
    const end = p.endDate ? parseLocalDate(p.endDate) : start
    const sMs = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())
    const eMs = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate())
    return ms >= sMs && ms <= eMs
  })
}

function getDateMilestones(milestones: WorkspaceMilestoneDto[], d: Date): WorkspaceMilestoneDto[] {
  const ms = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  return milestones.filter(m => {
    const range = getMilestonePointRange(m)
    if (!range) return false
    const sMs = Date.UTC(range.start.getFullYear(), range.start.getMonth(), range.start.getDate())
    const eMs = Date.UTC(range.end.getFullYear(), range.end.getMonth(), range.end.getDate())
    return ms >= sMs && ms <= eMs
  })
}

// ─── PC 終日レーン割り当て ─────────────────────────────────────────

interface PackedAllDay {
  projects: CalEvent[]
  gcal: GcalDisplayEvent[]
  milestones: MilestoneDisplayEvent[]
}

/**
 * プロジェクト・Googleカレンダー終日・マイルストーンを週ごとに1つのレーンへ詰める。
 * 開始日順に割り当て、同じ開始日ではプロジェクトとGoogle終日（長い順）をマイルストーン（開始時刻順）より先にする。
 * 種類を開始日より優先すると区間の first-fit が崩れ、重なりが2件でも3行使うことがあるため、開始日を先に比べる。
 * 各アイテムは占有する日すべてで空いている最小の row を取る。
 */
export function packUnifiedAllDayRows(
  projects: CalEvent[],
  gcal: GcalDisplayEvent[],
  milestones: MilestoneDisplayEvent[],
): PackedAllDay {
  interface Entry { kind: 'project' | 'gcal' | 'milestone'; index: number; week: number; day: number; span: number; time: string }
  const entries: Entry[] = [
    ...projects.map((e, index): Entry => ({ kind: 'project', index, week: e.week, day: e.day, span: e.span, time: '' })),
    ...gcal.map((e, index): Entry => ({ kind: 'gcal', index, week: e.week, day: e.day, span: e.span, time: '' })),
    ...milestones.map((e, index): Entry => ({ kind: 'milestone', index, week: e.week, day: e.day, span: e.span, time: e.milestone.startTime ?? '' })),
  ]
  const group = (e: Entry) => (e.kind === 'milestone' ? 1 : 0)
  entries.sort((a, b) => {
    if (a.day !== b.day) return a.day - b.day
    if (group(a) !== group(b)) return group(a) - group(b)
    if (group(a) === 0) return b.span - a.span
    if (a.time !== b.time) return a.time < b.time ? -1 : 1
    return b.span - a.span
  })

  const occupancy = new Map<number, boolean[][]>()
  const rows = { project: [] as number[], gcal: [] as number[], milestone: [] as number[] }
  for (const e of entries) {
    const weekRows = occupancy.get(e.week) ?? []
    occupancy.set(e.week, weekRows)
    let row = 0
    for (;;) {
      const used = weekRows[row] ?? []
      let free = true
      for (let d = e.day; d < e.day + e.span; d++) if (used[d]) { free = false; break }
      if (free) break
      row++
    }
    const used = weekRows[row] ?? []
    for (let d = e.day; d < e.day + e.span; d++) used[d] = true
    weekRows[row] = used
    rows[e.kind][e.index] = row
  }

  return {
    projects: projects.map((e, i) => ({ ...e, row: rows.project[i]! })),
    gcal: gcal.map((e, i) => ({ ...e, row: rows.gcal[i]! })),
    milestones: milestones.map((e, i) => ({ ...e, row: rows.milestone[i]! })),
  }
}

/** 一部の日だけ表示するアイテムの区間。index は渡した items の位置 */
interface RowSegment { index: number; week: number; day: number; span: number }

interface RowItem { week: number; day: number; span: number; row: number; name: string }

/**
 * 週行に収まる行数を超えたアイテムを隠し、隠れた日の最終可視行を「+N」用に確保する。
 * 最終可視行のアイテムが覆う日のどれかに隠れ分がある場合は、そのアイテムも隠す（不動点まで繰り返す）。
 * 隠れたのが1件だけの日は「+1」と同じ1行で本体を出せるため、その日の分だけ切り出して segments で返す（最終可視行に置く）。
 */
export function computeRowVisibility(
  items: RowItem[],
  maxRows: number,
): { visible: boolean[]; hiddenByDay: Map<string, string[]>; segments: RowSegment[] } {
  const visible = items.map(it => it.row < maxRows)
  const dayKey = (week: number, day: number) => `${week}-${day}`
  const collect = () => {
    const map = new Map<string, string[]>()
    items.forEach((it, i) => {
      if (visible[i]) return
      for (let d = it.day; d < it.day + it.span; d++) {
        const k = dayKey(it.week, d)
        map.set(k, [...(map.get(k) ?? []), it.name])
      }
    })
    return map
  }
  let hiddenByDay = collect()
  for (let guard = 0; guard < 8; guard++) {
    let changed = false
    items.forEach((it, i) => {
      if (!visible[i] || it.row !== maxRows - 1) return
      for (let d = it.day; d < it.day + it.span; d++) {
        if (hiddenByDay.has(dayKey(it.week, d))) { visible[i] = false; changed = true; break }
      }
    })
    if (!changed) break
    hiddenByDay = collect()
  }
  const segments: RowSegment[] = []
  items.forEach((it, index) => {
    if (visible[index]) return
    let current: RowSegment | null = null
    for (let day = it.day; day < it.day + it.span; day++) {
      if (hiddenByDay.get(dayKey(it.week, day))?.length !== 1) { current = null; continue }
      if (current) current.span++
      else segments.push(current = { index, week: it.week, day, span: 1 })
    }
  })
  for (const { week, day, span } of segments) {
    for (let d = day; d < day + span; d++) hiddenByDay.delete(dayKey(week, d))
  }
  return { visible, hiddenByDay, segments }
}

/** 1週行に収まる終日アイテムの行数（日付エリアと余白を除く） */
export function rowsFittingInWeek(weekRowHeight: number): number {
  return Math.max(1, Math.floor((weekRowHeight - DATE_AREA - WEEK_ROW_PADDING_BOTTOM + EVENT_GAP) / (EVENT_H + EVENT_GAP)))
}

// ─── PC Calendar grid ──────────────────────────────────────────────

const DATE_AREA = 28
const EVENT_H = 22
const EVENT_GAP = 2
const WEEK_ROW_PADDING_BOTTOM = 4
const MILESTONE_DOT = 7

/** マイルストーンを「● テキスト」で描く（箱なし）。月・週ビューで共通 */
const MilestoneDotText = ({
  label, color, completed, style, onClick,
}: {
  label: string
  color: string
  completed: boolean
  style: React.CSSProperties
  onClick: () => void
}) => (
  <button
    onClick={onClick}
    style={{
      position: 'absolute', height: EVENT_H,
      display: 'flex', alignItems: 'center', gap: 5,
      background: 'transparent', border: 'none',
      color: completed ? 'var(--text-4)' : color,
      fontSize: 'var(--fs-xs)', fontWeight: 600,
      padding: '0 4px', textAlign: 'left',
      fontFamily: 'inherit', pointerEvents: 'auto', cursor: 'pointer',
      opacity: completed ? 0.65 : 1,
      ...style,
    }}
    onMouseDown={e2 => e2.stopPropagation()}
    title={label}
  >
    <span style={{ width: MILESTONE_DOT, height: MILESTONE_DOT, borderRadius: '50%', background: completed ? 'var(--text-4)' : color, flexShrink: 0 }} />
    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{label}</span>
  </button>
)

interface CalendarGridProps {
  year: number
  month: number
  weekStartsOn?: CalendarWeekStart
  events: CalEvent[]
  gcalEvents?: GcalDisplayEvent[]
  milestoneEvents?: MilestoneDisplayEvent[]
  onEventClick: (project: ProjectDto) => void
  onMilestoneClick: (milestone: WorkspaceMilestoneDto) => void
  onDateSelect: (start: string, end: string) => void
  isLoading: boolean
}

interface OpenDay {
  week: number
  day: number
  trigger: HTMLElement
  portalHost: HTMLElement
  anchorRect: { left: number; top: number; width: number }
}

function formatISO(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

interface GcalCalendarPopoverProps {
  containerRef: React.RefObject<HTMLDivElement | null>
  calendars: { name: string; color: string }[]
  hidden: string[]
  onChange: (hidden: string[]) => void
  onClose: () => void
}

const GcalCalendarPopover = ({ containerRef, calendars, hidden, onChange, onClose }: GcalCalendarPopoverProps) => {
  const t = useT()
  const ref = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        ref.current && !ref.current.contains(e.target as Node) &&
        containerRef.current && !containerRef.current.contains(e.target as Node)
      ) onClose()
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [containerRef, onClose])

  const toggle = (name: string) =>
    onChange(hidden.includes(name) ? hidden.filter(x => x !== name) : [...hidden, name])

  return (
    <div ref={ref} style={{
      position: 'absolute', top: '100%', right: 0, marginTop: 4,
      width: 220, background: 'var(--card)', border: '1px solid var(--border)',
      borderRadius: 10, boxShadow: 'var(--shadow-lg)', zIndex: 'var(--z-dropdown)', padding: 12,
    }}>
      <div className="section-label" style={{ marginBottom: 8 }}>
        {t('Calendars to show')}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {calendars.map(c => (
          <label
            key={c.name}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6, cursor: 'pointer' }}
            className="hover-bg"
          >
            <input
              type="checkbox"
              checked={!hidden.includes(c.name)}
              onChange={() => toggle(c.name)}
              style={{ width: 14, height: 14, accentColor: c.color, cursor: 'pointer' }}
            />
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: c.color, flexShrink: 0 }} />
            <span style={{ fontSize: 'var(--fs-md)', color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name === UNNAMED_CALENDAR ? t('(Untitled)') : c.name}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

const CalendarGrid = ({ year, month, weekStartsOn = 'sunday', events, gcalEvents = [], milestoneEvents = [], onEventClick, onMilestoneClick, onDateSelect, isLoading }: CalendarGridProps) => {
  const t = useT()
  const days = weekdayLabels(weekStartsOn)
  const cells = buildCells(year, month, weekStartsOn)
  const flatCells = cells.flat()
  const gridBodyRef = React.useRef<HTMLDivElement>(null)
  const [bodyHeight, setBodyHeight] = React.useState<number | null>(null)

  React.useEffect(() => {
    const el = gridBodyRef.current
    if (!el) return
    const update = () => setBodyHeight(el.clientHeight)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const packed = React.useMemo(
    () => packUnifiedAllDayRows(events, gcalEvents, milestoneEvents),
    [events, gcalEvents, milestoneEvents],
  )
  const maxRows = bodyHeight === null ? Infinity : rowsFittingInWeek(bodyHeight / 6)
  const visibility = React.useMemo(() => {
    const items = [
      ...packed.projects.map(e => ({ week: e.week, day: e.day, span: e.span, row: e.row, name: e.project.title })),
      ...packed.gcal.map(e => ({ week: e.week, day: e.day, span: e.span, row: e.row, name: e.title })),
      ...packed.milestones.map(e => ({ week: e.week, day: e.day, span: e.span, row: e.row, name: formatMilestoneLabel(e.milestone, t) })),
    ]
    const result = computeRowVisibility(items, maxRows)
    const pn = packed.projects.length
    const gn = packed.gcal.length
    const pick = <T extends { day: number; span: number; row: number }>(list: T[], offset: number): T[] => [
      ...list.filter((_, i) => result.visible[offset + i]),
      ...result.segments
        .filter(seg => seg.index >= offset && seg.index < offset + list.length)
        .map(seg => ({ ...list[seg.index - offset]!, day: seg.day, span: seg.span, row: maxRows - 1 })),
    ]
    return {
      projects: pick(packed.projects, 0),
      gcal: pick(packed.gcal, pn),
      milestones: pick(packed.milestones, pn + gn),
      hiddenByDay: result.hiddenByDay,
    }
  }, [packed, maxRows, t])
  const [openDay, setOpenDay] = React.useState<OpenDay | null>(null)
  const closeDay = React.useCallback(() => {
    openDay?.trigger.focus()
    setOpenDay(null)
  }, [openDay])
  // 月を移ると同じ位置のセルが別の日になるため、開いたままにしない
  React.useEffect(() => { setOpenDay(null) }, [year, month, weekStartsOn])

  const openDayEvents = (week: number, day: number, trigger: HTMLElement) => {
    const grid = gridBodyRef.current
    const portalHost = portalHostFor(trigger)
    if (!grid || !portalHost) return
    const rect = grid.getBoundingClientRect()
    const width = rect.width / 7
    setOpenDay({
      week, day, trigger, portalHost,
      anchorRect: { left: rect.left + day * width, top: rect.top + week * (rect.height / 6), width },
    })
  }

  const openDayItems = React.useMemo((): DayEventItem[] => {
    if (!openDay) return []
    const covers = (e: { week: number; day: number; span: number }) => e.week === openDay.week && eventCoversDay(e, openDay.day)
    const period = (start: string | null, end: string | null) => (end && end !== start ? formatDateRange(start, end) : '')
    // 開いた先のパネルを閉じたときに戻れるよう、先に「他 N 件」へフォーカスを返す
    const closeThen = (action: () => void) => () => { closeDay(); action() }
    return [
      ...packed.projects.filter(covers).map(e => ({
        row: e.row,
        item: {
          key: `c-${e.project.id}`, kind: 'project' as const, label: e.project.title,
          color: e.project.statusColor ?? '#9CA3AF',
          period: period(e.project.startDate, e.project.endDate),
          onClick: closeThen(() => onEventClick(e.project)),
        },
      })),
      ...packed.milestones.filter(covers).map(e => ({
        row: e.row,
        item: {
          key: `m-${e.milestone.id}`, kind: 'milestone' as const, label: formatMilestoneLabel(e.milestone, t),
          color: e.project?.statusColor ?? '#64748B',
          period: period(e.milestone.startDate, e.milestone.endDate), completed: e.milestone.completed,
          onClick: closeThen(() => onMilestoneClick(e.milestone)),
        },
      })),
      ...packed.gcal.filter(covers).map(e => ({
        row: e.row,
        item: {
          key: `g-${e.row}-${e.id}`, kind: 'gcal' as const, label: e.title, color: e.color,
          period: period(e.startDate, e.endDate), href: e.htmlLink,
        },
      })),
    ].sort((a, b) => a.row - b.row).map(({ item }) => item)
  }, [openDay, closeDay, packed, onEventClick, onMilestoneClick, t])

  const isDragging = React.useRef(false)
  const [dragStart, setDragStart] = React.useState<string | null>(null)
  const [dragEnd, setDragEnd] = React.useState<string | null>(null)

  const getCellDateFromPoint = (clientX: number, clientY: number): string | null => {
    const el = gridBodyRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    const col = Math.floor(x / (rect.width / 7))
    const row = Math.floor(y / (rect.height / 6))
    if (col < 0 || col > 6 || row < 0 || row > 5) return null
    const cell = flatCells[row * 7 + col]
    return cell ? formatISO(cell.fullDate) : null
  }

  const getRangeEdges = (a: string | null, b: string | null): [string, string] | null => {
    if (!a || !b) return null
    return a <= b ? [a, b] : [b, a]
  }

  const inDragRange = (date: string): boolean => {
    const edges = getRangeEdges(dragStart, dragEnd)
    if (!edges) return false
    return date >= edges[0] && date <= edges[1]
  }

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    const date = getCellDateFromPoint(e.clientX, e.clientY)
    if (!date) return
    e.preventDefault()
    isDragging.current = true
    setDragStart(date)
    setDragEnd(date)
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging.current) return
    const date = getCellDateFromPoint(e.clientX, e.clientY)
    if (date) setDragEnd(date)
  }

  const finalizeDrag = (clientX: number, clientY: number) => {
    if (!isDragging.current) return
    isDragging.current = false
    const endDate = getCellDateFromPoint(clientX, clientY) ?? dragEnd
    const edges = getRangeEdges(dragStart, endDate)
    setDragStart(null)
    setDragEnd(null)
    if (edges) onDateSelect(edges[0], edges[1])
  }

  const handleMouseUp = (e: React.MouseEvent) => finalizeDrag(e.clientX, e.clientY)

  React.useEffect(() => {
    const onWindowMouseUp = (e: MouseEvent) => {
      if (isDragging.current) finalizeDrag(e.clientX, e.clientY)
    }
    window.addEventListener('mouseup', onWindowMouseUp)
    return () => window.removeEventListener('mouseup', onWindowMouseUp)
  }, [dragStart, dragEnd]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div data-testid="month-calendar" style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
        {days.map((d, i) => (
          <div key={d} data-testid="weekday-label" style={{
            padding: '8px 12px', fontSize: 'var(--fs-sm)', fontWeight: 500,
            color: weekdayColor(columnWeekday(i, weekStartsOn), 'var(--text-3)'),
            textAlign: 'left',
          }}>{t(d)}</div>
        ))}
      </div>

      <div
        ref={gridBodyRef}
        style={{ flex: 1, position: 'relative', overflow: 'hidden', cursor: isDragging.current ? 'crosshair' : 'default', userSelect: 'none' }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gridTemplateRows: 'repeat(6, 1fr)', height: '100%' }}>
          {flatCells.map((cell, i) => {
            const week = Math.floor(i / 7)
            const day = i % 7
            const dateStr = formatISO(cell.fullDate)
            const highlighted = inDragRange(dateStr)
            return (
              <div key={i} style={{
                borderRight: day < 6 ? '1px solid var(--border)' : 'none',
                borderBottom: week < 5 ? '1px solid var(--border)' : 'none',
                padding: 6,
                background: highlighted
                  ? 'var(--accent-soft)'
                  : cell.isToday
                    ? 'var(--accent-soft)'
                    : 'transparent',
                transition: 'background .05s',
              }}>
                <span style={{
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 'var(--fs-md)', fontWeight: cell.isToday ? 600 : 500,
                  width: cell.isToday ? 24 : 'auto', height: cell.isToday ? 24 : 'auto',
                  borderRadius: cell.isToday ? '50%' : 0,
                  background: cell.isToday ? 'var(--accent)' : 'transparent',
                  color: cell.isToday
                    ? 'var(--on-accent)'
                    : cell.isOther
                      ? 'var(--text-4)'
                      : weekdayColor(cell.fullDate.getDay(), 'var(--text-2)'),
                }}>{cell.date}</span>
              </div>
            )
          })}
        </div>

        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          {isLoading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} style={{
                position: 'absolute',
                left: `calc(${((i * 2) % 7 / 7) * 100}% + 4px)`,
                top: `calc(${Math.floor(i / 3)} / 6 * 100% + ${DATE_AREA}px)`,
                width: `calc(${(2 / 7) * 100}% - 8px)`,
                height: EVENT_H, borderRadius: 5,
                background: 'var(--card-2)', animation: 'pulse 1.5s infinite',
              }} />
            ))
          ) : (
            <>
              {/* 高さが変わると表示中の並びが変わるため、添字ではなく予定と区間で識別する */}
              {visibility.projects.map(e => {
                const barColor = e.project.statusColor ?? '#9CA3AF'
                const cfg = { bg: barColor + '18', bar: barColor, text: barColor }
                const colW = 100 / 7
                const left = `calc(${e.day * colW}% + 4px)`
                const width = `calc(${e.span * colW}% - 8px)`
                const topOffset = DATE_AREA + e.row * (EVENT_H + EVENT_GAP)
                const top = `calc(${e.week} / 6 * 100% + ${topOffset}px)`
                return (
                  <button
                    key={`c-${e.project.id}-${e.week}-${e.day}`}
                    onClick={() => onEventClick(e.project)}
                    style={{
                      position: 'absolute', left, top, width,
                      height: EVENT_H, borderRadius: 5,
                      background: cfg.bg, color: cfg.text,
                      border: 'none', borderLeft: `3px solid ${cfg.bar}`,
                      fontSize: 'var(--fs-xs)', fontWeight: 600,
                      padding: '0 7px', textAlign: 'left',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      fontFamily: 'inherit', pointerEvents: 'auto', cursor: 'pointer',
                      transition: 'filter .1s',
                    }}
                    onMouseDown={e2 => e2.stopPropagation()}
                    onMouseEnter={e2 => { (e2.currentTarget as HTMLElement).style.filter = 'brightness(0.95)' }}
                    onMouseLeave={e2 => { (e2.currentTarget as HTMLElement).style.filter = 'none' }}
                    title={e.project.title}
                  >
                    {e.project.title}
                  </button>
                )
              })}
              {visibility.milestones.map(e => {
                const barColor = e.project?.statusColor ?? '#64748B'
                const label = formatMilestoneLabel(e.milestone, t)
                const colW = 100 / 7
                const left = `calc(${e.day * colW}% + 4px)`
                const width = `calc(${e.span * colW}% - 8px)`
                const topOffset = DATE_AREA + e.row * (EVENT_H + EVENT_GAP)
                const top = `calc(${e.week} / 6 * 100% + ${topOffset}px)`
                return (
                  <MilestoneDotText
                    key={`m-${e.milestone.id}-${e.week}-${e.day}`}
                    label={label}
                    color={barColor}
                    completed={e.milestone.completed}
                    style={{ left, top, width }}
                    onClick={() => onMilestoneClick(e.milestone)}
                  />
                )
              })}
              {visibility.gcal.map(e => {
                const colW = 100 / 7
                const left = `calc(${e.day * colW}% + 4px)`
                const width = `calc(${e.span * colW}% - 8px)`
                const topOffset = DATE_AREA + e.row * (EVENT_H + EVENT_GAP)
                const top = `calc(${e.week} / 6 * 100% + ${topOffset}px)`
                const el = (
                  <div
                    key={`g-${e.id}-${e.week}-${e.day}-${e.row}`}
                    style={{
                      position: 'absolute', left, top, width,
                      height: EVENT_H, borderRadius: 5,
                      background: e.color + '15', color: e.color,
                      borderLeft: `3px dashed ${e.color}`,
                      fontSize: 'var(--fs-xs)', fontWeight: 500,
                      padding: '0 7px',
                      display: 'flex', alignItems: 'center',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      opacity: 0.85,
                    }}
                    title={e.title}
                  >
                    {e.title}
                  </div>
                )
                if (e.htmlLink) {
                  return (
                    <a
                      key={`g-${e.id}-${e.week}-${e.day}-${e.row}`}
                      href={e.htmlLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        position: 'absolute', left, top, width,
                        height: EVENT_H, borderRadius: 5,
                        background: e.color + '15', color: e.color,
                        borderLeft: `3px dashed ${e.color}`,
                        fontSize: 'var(--fs-xs)', fontWeight: 500,
                        padding: '0 7px',
                        display: 'flex', alignItems: 'center',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        opacity: 0.85,
                        textDecoration: 'none',
                        pointerEvents: 'auto',
                        cursor: 'pointer',
                      }}
                      title={t('Open {title} in Google Calendar', { title: e.title })}
                      onMouseDown={e2 => e2.stopPropagation()}
                    >
                      {e.title}
                    </a>
                  )
                }
                return el
              })}
              {Array.from(visibility.hiddenByDay.entries()).map(([key, names]) => {
                const [weekStr, dayStr] = key.split('-')
                const week = Number(weekStr)
                const day = Number(dayStr)
                const colW = 100 / 7
                const topOffset = DATE_AREA + (maxRows - 1) * (EVENT_H + EVENT_GAP)
                const moreLabel = t('{count} more', { count: names.length })
                return (
                  <button
                    type="button"
                    key={`more-${key}`}
                    className="hover-bg"
                    aria-haspopup="dialog"
                    aria-expanded={openDay?.week === week && openDay.day === day}
                    aria-label={`${formatDateLabel(flatCells[week * 7 + day]!.fullDate, t)} ${moreLabel}`}
                    onClick={e2 => openDayEvents(week, day, e2.currentTarget)}
                    style={{
                      position: 'absolute',
                      left: `calc(${day * colW}% + 4px)`,
                      top: `calc(${week} / 6 * 100% + ${topOffset}px)`,
                      width: `calc(${colW}% - 8px)`,
                      height: EVENT_H, padding: '0 4px',
                      display: 'flex', alignItems: 'center',
                      border: 'none', borderRadius: 5, background: 'transparent', textAlign: 'left',
                      fontFamily: 'inherit', cursor: 'pointer',
                      fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-3)',
                      whiteSpace: 'nowrap', pointerEvents: 'auto',
                    }}
                    title={names.join('\n')}
                    onMouseDown={e2 => e2.stopPropagation()}
                  >
                    {moreLabel}
                  </button>
                )
              })}
            </>
          )}
        </div>
      </div>

      {/* portal でも React のイベントは親へ伝わるため、日付選択のハンドラを持つグリッドの外に置く */}
      {openDay && openDayItems.length > 0 && (
        <DayEventsPopover
          title={formatDateLabel(flatCells[openDay.week * 7 + openDay.day]!.fullDate, t)}
          items={openDayItems}
          anchorRect={openDay.anchorRect}
          portalHost={openDay.portalHost}
          onClose={closeDay}
        />
      )}
    </div>
  )
}

// ─── PC Week grid ────────────────────────────────────────────────

const HOUR_HEIGHT = 48
const GUTTER_W = 48

interface CalendarWeekGridProps {
  weekStart: Date
  events: CalEvent[]
  gcalEvents?: GcalDisplayEvent[]
  milestoneEvents?: MilestoneDisplayEvent[]
  timedEvents?: GcalTimedEvent[]
  onEventClick: (project: ProjectDto) => void
  onMilestoneClick: (milestone: WorkspaceMilestoneDto) => void
  onDateSelect: (start: string, end: string) => void
  isLoading: boolean
}

const CalendarWeekGrid = ({ weekStart, events, gcalEvents = [], milestoneEvents = [], timedEvents = [], onEventClick, onMilestoneClick, onDateSelect, isLoading }: CalendarWeekGridProps) => {
  const t = useT()
  const today = new Date()
  const cells = Array.from({ length: 7 }, (_, day) => {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + day)
    return { date: d.getDate(), fullDate: d, isToday: d.toDateString() === today.toDateString() }
  })

  const gridBodyRef = React.useRef<HTMLDivElement>(null)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [scrollbarWidth, setScrollbarWidth] = React.useState(0)
  const isDragging = React.useRef(false)
  const [dragStart, setDragStart] = React.useState<string | null>(null)
  const [dragEnd, setDragEnd] = React.useState<string | null>(null)

  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => setScrollbarWidth(el.offsetWidth - el.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const getCellDateFromPoint = (clientX: number): string | null => {
    const el = gridBodyRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    const x = clientX - rect.left
    const col = Math.floor(x / (rect.width / 7))
    if (col < 0 || col > 6) return null
    return formatISO(cells[col]!.fullDate)
  }

  const getRangeEdges = (a: string | null, b: string | null): [string, string] | null => {
    if (!a || !b) return null
    return a <= b ? [a, b] : [b, a]
  }

  const inDragRange = (date: string): boolean => {
    const edges = getRangeEdges(dragStart, dragEnd)
    if (!edges) return false
    return date >= edges[0] && date <= edges[1]
  }

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    const date = getCellDateFromPoint(e.clientX)
    if (!date) return
    e.preventDefault()
    isDragging.current = true
    setDragStart(date)
    setDragEnd(date)
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging.current) return
    const date = getCellDateFromPoint(e.clientX)
    if (date) setDragEnd(date)
  }

  const finalizeDrag = (clientX: number) => {
    if (!isDragging.current) return
    isDragging.current = false
    const endDate = getCellDateFromPoint(clientX) ?? dragEnd
    const edges = getRangeEdges(dragStart, endDate)
    setDragStart(null)
    setDragEnd(null)
    if (edges) onDateSelect(edges[0], edges[1])
  }

  const handleMouseUp = (e: React.MouseEvent) => finalizeDrag(e.clientX)

  React.useEffect(() => {
    const onWindowMouseUp = (e: MouseEvent) => {
      if (isDragging.current) finalizeDrag(e.clientX)
    }
    window.addEventListener('mouseup', onWindowMouseUp)
    return () => window.removeEventListener('mouseup', onWindowMouseUp)
  }, [dragStart, dragEnd]) // eslint-disable-line react-hooks/exhaustive-deps

  const packed = React.useMemo(
    () => packUnifiedAllDayRows(events, gcalEvents, milestoneEvents),
    [events, gcalEvents, milestoneEvents],
  )
  const maxRow = Math.max(-1, ...packed.projects.map(e => e.row), ...packed.gcal.map(e => e.row), ...packed.milestones.map(e => e.row))
  const bodyHeight = DATE_AREA + (maxRow + 1) * (EVENT_H + EVENT_GAP) + EVENT_GAP

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      {/* 曜日ヘッダー */}
      <div style={{ display: 'grid', gridTemplateColumns: `${GUTTER_W}px repeat(7, 1fr)`, borderBottom: '1px solid var(--border)', flexShrink: 0, paddingRight: scrollbarWidth }}>
        <div />
        {cells.map((cell, i) => (
          <div key={i} style={{
            padding: '8px 12px', fontSize: 'var(--fs-sm)', fontWeight: 500,
            color: weekdayColor(cell.fullDate.getDay(), 'var(--text-3)'),
            textAlign: 'left',
            display: 'flex', alignItems: 'center', gap: 6,
          }}>
            {t(WEEKDAY_KEYS[cell.fullDate.getDay()]!)}
            <span style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 'var(--fs-md)', fontWeight: cell.isToday ? 600 : 500,
              width: 22, height: 22, borderRadius: '50%',
              background: cell.isToday ? 'var(--accent)' : 'transparent',
              color: cell.isToday ? 'var(--on-accent)' : 'var(--text-2)',
            }}>{cell.date}</span>
          </div>
        ))}
      </div>

      {/* 終日エリア（Cairnプロジェクト・終日Googleイベント） */}
      <div style={{ display: 'grid', gridTemplateColumns: `${GUTTER_W}px repeat(7, 1fr)`, borderBottom: '1px solid var(--border)', flexShrink: 0, paddingRight: scrollbarWidth }}>
        <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-3)', textAlign: 'center', paddingTop: 6 }}>{t('All day')}</div>
        <div
          ref={gridBodyRef}
          style={{ gridColumn: '2 / -1', position: 'relative', minHeight: Math.max(bodyHeight, 32), cursor: isDragging.current ? 'crosshair' : 'default', userSelect: 'none' }}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', position: 'absolute', inset: 0 }}>
            {cells.map((cell, i) => {
              const dateStr = formatISO(cell.fullDate)
              const highlighted = inDragRange(dateStr)
              return (
                <div key={i} style={{
                  borderRight: i < 6 ? '1px solid var(--border)' : 'none',
                  background: highlighted || cell.isToday ? 'var(--accent-soft)' : 'transparent',
                  transition: 'background .05s',
                }} />
              )
            })}
          </div>

          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            {isLoading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <div key={i} style={{
                  position: 'absolute',
                  left: `calc(${(i % 7) / 7 * 100}% + 4px)`,
                  top: DATE_AREA + i * (EVENT_H + EVENT_GAP),
                  width: `calc(${(2 / 7) * 100}% - 8px)`,
                  height: EVENT_H, borderRadius: 5,
                  background: 'var(--card-2)', animation: 'pulse 1.5s infinite',
                }} />
              ))
            ) : (
              <>
                {packed.projects.map((e, i) => {
                  const barColor = e.project.statusColor ?? '#9CA3AF'
                  const cfg = { bg: barColor + '18', bar: barColor, text: barColor }
                  const colW = 100 / 7
                  const left = `calc(${e.day * colW}% + 4px)`
                  const width = `calc(${e.span * colW}% - 8px)`
                  const top = DATE_AREA + e.row * (EVENT_H + EVENT_GAP)
                  return (
                    <button
                      key={`c-${i}`}
                      onClick={() => onEventClick(e.project)}
                      style={{
                        position: 'absolute', left, top, width,
                        height: EVENT_H, borderRadius: 5,
                        background: cfg.bg, color: cfg.text,
                        border: 'none', borderLeft: `3px solid ${cfg.bar}`,
                        fontSize: 'var(--fs-xs)', fontWeight: 600,
                        padding: '0 7px', textAlign: 'left',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        fontFamily: 'inherit', pointerEvents: 'auto', cursor: 'pointer',
                        transition: 'filter .1s',
                      }}
                      onMouseDown={e2 => e2.stopPropagation()}
                      onMouseEnter={e2 => { (e2.currentTarget as HTMLElement).style.filter = 'brightness(0.95)' }}
                      onMouseLeave={e2 => { (e2.currentTarget as HTMLElement).style.filter = 'none' }}
                      title={e.project.title}
                    >
                      {e.project.title}
                    </button>
                  )
                })}
                {packed.milestones.map((e, i) => {
                  const barColor = e.project?.statusColor ?? '#64748B'
                  const label = formatMilestoneLabel(e.milestone, t)
                  const colW = 100 / 7
                  const left = `calc(${e.day * colW}% + 4px)`
                  const width = `calc(${e.span * colW}% - 8px)`
                  const top = DATE_AREA + e.row * (EVENT_H + EVENT_GAP)
                  return (
                    <MilestoneDotText
                      key={`m-${i}`}
                      label={label}
                      color={barColor}
                      completed={e.milestone.completed}
                      style={{ left, top, width }}
                      onClick={() => onMilestoneClick(e.milestone)}
                    />
                  )
                })}
                {packed.gcal.map((e, i) => {
                  const colW = 100 / 7
                  const left = `calc(${e.day * colW}% + 4px)`
                  const width = `calc(${e.span * colW}% - 8px)`
                  const top = DATE_AREA + e.row * (EVENT_H + EVENT_GAP)
                  const style: React.CSSProperties = {
                    position: 'absolute', left, top, width,
                    height: EVENT_H, borderRadius: 5,
                    background: e.color + '15', color: e.color,
                    borderLeft: `3px dashed ${e.color}`,
                    fontSize: 'var(--fs-xs)', fontWeight: 500,
                    padding: '0 7px',
                    display: 'flex', alignItems: 'center',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    opacity: 0.85,
                  }
                  if (e.htmlLink) {
                    return (
                      <a
                        key={`g-${i}`}
                        href={e.htmlLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ ...style, textDecoration: 'none', pointerEvents: 'auto', cursor: 'pointer' }}
                        title={t('Open {title} in Google Calendar', { title: e.title })}
                        onMouseDown={e2 => e2.stopPropagation()}
                      >
                        {e.title}
                      </a>
                    )
                  }
                  return <div key={`g-${i}`} style={style} title={e.title}>{e.title}</div>
                })}
              </>
            )}
          </div>
        </div>
      </div>

      {/* 時間グリッド（Googleカレンダーの時刻指定イベント） */}
      <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
        <div style={{ display: 'grid', gridTemplateColumns: `${GUTTER_W}px 1fr`, height: 24 * HOUR_HEIGHT }}>
          <div style={{ position: 'relative' }}>
            {Array.from({ length: 24 }).map((_, h) => (
              <div key={h} style={{
                position: 'absolute', top: h * HOUR_HEIGHT - 6, right: 8,
                fontSize: 'var(--fs-2xs)', color: 'var(--text-3)', whiteSpace: 'nowrap',
              }}>
                {h}:00
              </div>
            ))}
          </div>

          <div style={{ position: 'relative' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', height: '100%' }}>
              {cells.map((cell, i) => (
                <div key={i} style={{
                  position: 'relative',
                  borderRight: i < 6 ? '1px solid var(--border)' : 'none',
                  background: cell.isToday ? 'var(--accent-soft)' : 'transparent',
                }}>
                  {Array.from({ length: 24 }).map((_, h) => (
                    <div key={h} style={{
                      position: 'absolute', top: h * HOUR_HEIGHT, left: 0, right: 0,
                      borderTop: '1px solid var(--border)',
                    }} />
                  ))}
                </div>
              ))}
            </div>

            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
              {timedEvents.map((e, i) => {
                const colW = 100 / 7
                const segW = colW / e.cols
                const left = `calc(${e.day * colW + e.col * segW}% + 2px)`
                const width = `calc(${segW}% - 4px)`
                const top = (e.startMin / 60) * HOUR_HEIGHT
                const height = Math.max(((e.endMin - e.startMin) / 60) * HOUR_HEIGHT, 16)
                const style: React.CSSProperties = {
                  position: 'absolute', left, top, width, height,
                  borderRadius: 4,
                  background: e.color + '20', color: e.color,
                  borderLeft: `3px dashed ${e.color}`,
                  fontSize: 'var(--fs-xs)', fontWeight: 500, lineHeight: 1.3,
                  padding: '2px 5px',
                  overflow: 'hidden', textOverflow: 'ellipsis',
                  opacity: 0.9,
                }
                if (e.htmlLink) {
                  return (
                    <a
                      key={`t-${i}`}
                      href={e.htmlLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ ...style, textDecoration: 'none', pointerEvents: 'auto', cursor: 'pointer', display: 'block' }}
                      title={t('Open {title} in Google Calendar', { title: e.title })}
                    >
                      {e.title}
                    </a>
                  )
                }
                return <div key={`t-${i}`} style={style} title={e.title}>{e.title}</div>
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Mobile Calendar ───────────────────────────────────────────────

function formatDateLabel(d: Date, t: Translate): string {
  return t('{month}/{day} ({weekday})', {
    month: d.getMonth() + 1,
    day: d.getDate(),
    weekday: t(WEEKDAY_KEYS[d.getDay()]!),
  })
}

function formatDateRange(start: string | null, end: string | null): string {
  if (!start) return ''
  const fmt = (s: string) => {
    const d = parseLocalDate(s)
    return `${d.getMonth() + 1}/${d.getDate()}`
  }
  if (!end || end === start) return fmt(start)
  return `${fmt(start)}–${fmt(end)}`
}

function formatMilestoneDateRange(milestone: WorkspaceMilestoneDto, t: Translate): string {
  const fmt = (s: string) => {
    const d = parseLocalDate(s)
    return `${d.getMonth() + 1}/${d.getDate()}`
  }
  const start = milestone.startDate
  const end = milestone.endDate
  if (!start && !end) return ''
  if (!start && end) return t('–{end}', { end: fmt(end) })
  if (start && (!end || end === start)) return fmt(start)
  return `${fmt(start!)}–${fmt(end!)}`
}

/** Postgres の time 文字列（"19:00:00"）から秒を落として "19:00" にする */
export function trimTimeSeconds(time: string): string {
  const m = /^(\d{1,2}:\d{2}):\d{2}(?:\.\d+)?$/.exec(time)
  return m ? m[1]! : time
}

export function formatMilestoneTimeRange(
  rawMilestone: Pick<WorkspaceMilestoneDto, 'startTime' | 'endTime'>,
  t?: Translate,
): string {
  const milestone = {
    startTime: rawMilestone.startTime ? trimTimeSeconds(rawMilestone.startTime) : rawMilestone.startTime,
    endTime: rawMilestone.endTime ? trimTimeSeconds(rawMilestone.endTime) : rawMilestone.endTime,
  }
  if (milestone.startTime && milestone.endTime) {
    return t ? t('{start}–{end}', { start: milestone.startTime, end: milestone.endTime }) : `${milestone.startTime}〜${milestone.endTime}`
  }
  if (milestone.startTime) return t ? t('{start}–', { start: milestone.startTime }) : `${milestone.startTime}〜`
  if (milestone.endTime) return t ? t('–{end}', { end: milestone.endTime }) : `〜${milestone.endTime}`
  return ''
}

/** カレンダー用ラベル。時刻は点（開始日があれば開始時刻、なければ終了日の終了時刻）のものだけ表示する */
export function formatMilestoneLabel(
  milestone: Pick<WorkspaceMilestoneDto, 'projectTitle' | 'title' | 'startDate' | 'endDate' | 'startTime' | 'endTime'>,
  t?: Translate,
): string {
  const base = `${milestone.projectTitle} / ${milestone.title}`
  const point = getMilestonePoint(milestone)
  const timeLabel = point?.time ? formatMilestoneTimeRange(point.isEnd ? { startTime: null, endTime: point.time } : { startTime: point.time, endTime: null }, t) : ''
  return timeLabel ? `${base} ${timeLabel}` : base
}

interface MobileCalendarGridProps {
  year: number
  month: number
  weekStartsOn?: CalendarWeekStart
  events: CalEvent[]
  milestoneEvents: MilestoneDisplayEvent[]
  selectedDate: Date
  onSelectDate: (d: Date) => void
  onCreateDate?: (d: Date) => void
  onProjectClick: (project: ProjectDto) => void
  onMonthStep?: (step: -1 | 1) => void
}

const MOBILE_DATE_AREA = 26
const MOBILE_EVENT_H = 13
const MOBILE_MILESTONE_DOT = 5
const MOBILE_EVENT_GAP = 1
const MOBILE_MAX_EVENT_ROWS = 3

function eventCoversDay(e: { day: number; span: number }, col: number): boolean {
  return col >= e.day && col < e.day + e.span
}

type MobilePackedBar =
  | { kind: 'project'; row: number; day: number; span: number; week: number; project: ProjectDto }
  | { kind: 'milestone'; row: number; day: number; span: number; week: number; milestone: WorkspaceMilestoneDto; project: ProjectDto | null }

/** モバイル月表示はプロジェクトとマイルストーンを同一レーンに詰め、週の別日の予定で空きレーンを潰さない */
export function packMobileMonthBars(
  events: CalEvent[],
  milestoneEvents: MilestoneDisplayEvent[],
  week: number,
): MobilePackedBar[] {
  const items: Array<{
    day: number
    span: number
    kindRank: number
    build: (row: number) => MobilePackedBar
  }> = [
    ...events.filter(e => e.week === week).map(e => ({
      day: e.day,
      span: e.span,
      kindRank: 0,
      build: (row: number): MobilePackedBar => ({
        kind: 'project', row, day: e.day, span: e.span, week: e.week, project: e.project,
      }),
    })),
    ...milestoneEvents.filter(e => e.week === week).map(e => ({
      day: e.day,
      span: e.span,
      kindRank: 1,
      build: (row: number): MobilePackedBar => ({
        kind: 'milestone', row, day: e.day, span: e.span, week: e.week, milestone: e.milestone, project: e.project,
      }),
    })),
  ].sort((a, b) => a.day - b.day || b.span - a.span || a.kindRank - b.kindRank)

  const occupiedUntil: number[] = []
  return items.map(item => {
    let row = 0
    while ((occupiedUntil[row] ?? -1) >= item.day) row++
    occupiedUntil[row] = item.day + item.span - 1
    return item.build(row)
  })
}

/** 日付セルの +N は、見えているバー本数ではなくその日の最下段レーンの直下に置く */
export function mobileOverflowLane(coveringRows: number[], maxEventRows: number): { overflow: number; lane: number } | null {
  const visibleRows = coveringRows.filter(row => row < maxEventRows)
  const overflow = coveringRows.length - visibleRows.length
  if (overflow <= 0) return null
  return {
    overflow,
    lane: Math.max(-1, ...visibleRows) + 1,
  }
}

const MobileCalendarGrid = ({ year, month, weekStartsOn = 'sunday', events, milestoneEvents, selectedDate, onSelectDate, onCreateDate, onProjectClick, onMonthStep }: MobileCalendarGridProps) => {
  const t = useT()
  const days = weekdayLabels(weekStartsOn)
  const cells = buildCells(year, month, weekStartsOn)
  const colW = 100 / 7
  const swipe = useMonthSwipeNavigation(onMonthStep)

  return (
    <div
      data-testid="month-calendar"
      onTouchStart={swipe.onTouchStart}
      onTouchEnd={swipe.onTouchEnd}
      onClickCapture={swipe.onClickCapture}
      style={{ background: 'var(--card)', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', touchAction: 'none' }}
    >
      {/* Day headers */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
        {days.map((d, i) => (
          <div key={d} data-testid="weekday-label" style={{
            padding: '4px 0', fontSize: 'var(--fs-2xs)', fontWeight: 600, textAlign: 'center',
            color: weekdayColor(columnWeekday(i, weekStartsOn), 'var(--text-3)'),
          }}>{t(d)}</div>
        ))}
      </div>

      {/* Grid rows: PC と同じく週単位の span バーを日付セルの上に重ねる */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {cells.map((row, week) => {
        const packed = packMobileMonthBars(events, milestoneEvents, week)
        const visibleBars = packed.filter(e => e.row < MOBILE_MAX_EVENT_ROWS)

        return (
          <div key={week} style={{ position: 'relative', display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderBottom: week < 5 ? '1px solid var(--border)' : 'none', flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {row.map((cell, col) => {
              const isSelected = cell.fullDate.toDateString() === selectedDate.toDateString()

              return (
                <button
                  key={col}
                  type="button"
                  aria-label={formatDateLabel(cell.fullDate, t)}
                  onClick={() => {
                    if (isSelected && onCreateDate) {
                      onCreateDate(cell.fullDate)
                      return
                    }
                    onSelectDate(cell.fullDate)
                  }}
                  style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'flex-start',
                    justifyContent: 'flex-start',
                    padding: '3px 1px 4px',
                    border: 'none',
                    background: isSelected ? 'var(--accent-soft)' : 'transparent',
                    cursor: 'pointer', fontFamily: 'inherit',
                    height: '100%', width: '100%', minWidth: 0, overflow: 'hidden',
                  }}
                >
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    width: 22, height: 22, borderRadius: '50%', fontSize: 'var(--fs-sm)',
                    fontWeight: isSelected || cell.isToday ? 600 : 400,
                    background: isSelected || cell.isToday ? 'var(--accent)' : 'transparent',
                    color: isSelected || cell.isToday
                      ? 'var(--on-accent)'
                      : cell.isOther
                        ? 'var(--text-4)'
                        : weekdayColor(cell.fullDate.getDay(), 'var(--text)'),
                    lineHeight: 1, flexShrink: 0,
                  }}>
                    {cell.date}
                  </span>
                </button>
              )
            })}
            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
              {visibleBars.map(e => {
                const left = `calc(${e.day * colW}% + 1px)`
                const width = `calc(${e.span * colW}% - 2px)`
                const top = MOBILE_DATE_AREA + e.row * (MOBILE_EVENT_H + MOBILE_EVENT_GAP)
                if (e.kind === 'project') {
                  const barColor = e.project.statusColor ?? '#9CA3AF'
                  return (
                    <button
                      key={`c-${e.project.id}-${e.week}-${e.day}`}
                      type="button"
                      onClick={ev => { ev.stopPropagation(); onProjectClick(e.project) }}
                      style={{
                        position: 'absolute', left, top, width,
                        height: MOBILE_EVENT_H, borderRadius: 2,
                        background: barColor + '18', color: barColor,
                        border: 'none',
                        fontSize: 'var(--fs-2xs)', fontWeight: 600,
                        padding: '0 2px', textAlign: 'left',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        fontFamily: 'inherit', pointerEvents: 'auto', cursor: 'pointer',
                        lineHeight: `${MOBILE_EVENT_H}px`,
                      }}
                      title={e.project.title}
                    >
                      {e.project.title}
                    </button>
                  )
                }
                const barColor = e.project?.statusColor ?? '#64748B'
                const fgColor = e.milestone.completed ? 'var(--text-4)' : barColor
                const label = formatMilestoneLabel(e.milestone, t)
                return (
                  <button
                    key={`m-${e.milestone.id}-${e.week}-${e.day}`}
                    type="button"
                    onClick={ev => { ev.stopPropagation(); if (e.project) onProjectClick(e.project) }}
                    style={{
                      position: 'absolute', left, top, width,
                      height: MOBILE_EVENT_H,
                      display: 'flex', alignItems: 'center', gap: 3,
                      background: 'transparent',
                      color: fgColor,
                      border: 'none',
                      fontSize: 'var(--fs-2xs)', fontWeight: 600,
                      padding: '0 2px', textAlign: 'left',
                      overflow: 'hidden',
                      fontFamily: 'inherit', pointerEvents: 'auto', cursor: e.project ? 'pointer' : 'default',
                      lineHeight: `${MOBILE_EVENT_H}px`,
                      opacity: e.milestone.completed ? 0.65 : 1,
                    }}
                    title={label}
                  >
                    {/* PC と同じく、プロジェクトの帯と見分けるため箱なしの「● テキスト」で描く */}
                    <span aria-hidden style={{ width: MOBILE_MILESTONE_DOT, height: MOBILE_MILESTONE_DOT, borderRadius: '50%', background: fgColor, flexShrink: 0 }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{label}</span>
                  </button>
                )
              })}
              {row.map((_, col) => {
                const overflowInfo = mobileOverflowLane(
                  packed.filter(e => eventCoversDay(e, col)).map(e => e.row),
                  MOBILE_MAX_EVENT_ROWS,
                )
                if (!overflowInfo) return null
                return (
                  <div
                    key={`o-${col}`}
                    style={{
                      position: 'absolute',
                      left: `calc(${col * colW}% + 1px)`,
                      top: MOBILE_DATE_AREA + overflowInfo.lane * (MOBILE_EVENT_H + MOBILE_EVENT_GAP),
                      width: `calc(${colW}% - 2px)`,
                      fontSize: 'var(--fs-2xs)', color: 'var(--text-3)',
                      lineHeight: '12px',
                      overflow: 'hidden',
                    }}
                  >
                    +{overflowInfo.overflow}
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
      </div>
    </div>
  )
}

interface MobileDayEventsProps {
  date: Date
  projects: ProjectDto[]
  milestones: WorkspaceMilestoneDto[]
  projectMap: Map<string, ProjectDto>
  onCreateDate?: (d: Date) => void
  onProjectClick: (project: ProjectDto) => void
  isLoading: boolean
}

const MobileDayEvents = ({ date, projects, milestones, projectMap, onCreateDate, onProjectClick, isLoading }: MobileDayEventsProps) => {
  const t = useT()
  const dayProjects = getDateProjects(projects, date)
  const dayMilestones = getDateMilestones(milestones, date)

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'auto', paddingBottom: 'var(--mobile-nav-clearance)' }}>
      <div style={{
        padding: '12px 16px 8px',
        fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text-2)',
        borderBottom: '1px solid var(--divider)',
        position: 'sticky', top: 0, background: 'var(--bg)', zIndex: 1,
      }}>
        {formatDateLabel(date, t)}
      </div>

      {isLoading ? (
        <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} style={{ height: 56, borderRadius: 8, background: 'var(--card-2)' }} />
          ))}
        </div>
      ) : (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          {dayProjects.length === 0 && dayMilestones.length === 0 ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--text-4)', fontSize: 'var(--fs-md)', padding: '0 24px', textAlign: 'center' }}>
              <div>{t('Nothing scheduled')}</div>
              {onCreateDate && (
                <button
                  className="btn btn-primary"
                  onClick={() => onCreateDate(date)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Icon name="plus" size={13} strokeWidth={2.4} />
                  {t('New event on this day')}
                </button>
              )}
            </div>
          ) : null}
          {onCreateDate && (dayProjects.length > 0 || dayMilestones.length > 0) ? (
            <div style={{ padding: '12px 16px 8px', borderBottom: '1px solid var(--divider)' }}>
              <button
                className="btn btn-primary"
                onClick={() => onCreateDate(date)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Icon name="plus" size={13} strokeWidth={2.4} />
                {t('New event on this day')}
              </button>
            </div>
          ) : null}
          <div style={{ padding: '8px 0' }}>
          {dayProjects.map((p, i) => {
            const _c = p.statusColor ?? '#9CA3AF'
            const cfg = { bg: _c + '18', bar: _c, text: _c }
            const dateStr = formatDateRange(p.startDate, p.endDate)
            return (
              <button
                key={p.id}
                onClick={() => onProjectClick(p)}
                style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: 12,
                  padding: '12px 16px', border: 'none', background: 'transparent',
                  borderTop: i > 0 ? '1px solid var(--divider)' : 'none',
                  cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                }}
              >
                <div style={{ width: 3, alignSelf: 'stretch', borderRadius: 2, background: cfg.bar, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--text)', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.title}
                  </div>
                  {dateStr && (
                    <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginTop: 2 }}>{dateStr}</div>
                  )}
                </div>
                <StatusChip name={p.statusName ?? ''} color={p.statusColor ?? '#9CA3AF'} />
              </button>
            )
          })}
          {dayMilestones.map((m, i) => {
            const project = projectMap.get(m.projectId)
            const _c = project?.statusColor ?? '#64748B'
            const cfg = { bg: m.completed ? 'var(--card-2)' : _c + '12', bar: m.completed ? 'var(--text-4)' : _c, text: m.completed ? 'var(--text-4)' : _c }
            const dateStr = formatMilestoneDateRange(m, t)
            const label = formatMilestoneLabel(m, t)
            return (
              <button
                key={m.id}
                onClick={() => { if (project) onProjectClick(project) }}
                style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: 12,
                  padding: '10px 16px', border: 'none', background: 'transparent',
                  borderTop: dayProjects.length > 0 || i > 0 ? '1px solid var(--divider)' : 'none',
                  cursor: project ? 'pointer' : 'default', fontFamily: 'inherit', textAlign: 'left',
                  opacity: m.completed ? 0.7 : 1,
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: cfg.text, lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {label}
                  </div>
                  {dateStr && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginTop: 2 }}>{dateStr}</div>}
                </div>
              </button>
            )
          })}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Mobile week strip ─────────────────────────────────────────────

interface MobileWeekStripProps {
  weekStart: Date
  projects: ProjectDto[]
  milestones: WorkspaceMilestoneDto[]
  projectMap: Map<string, ProjectDto>
  selectedDate: Date
  onSelectDate: (d: Date) => void
}

const MobileWeekStrip = ({ weekStart, projects, milestones, projectMap, selectedDate, onSelectDate }: MobileWeekStripProps) => {
  const t = useT()
  const today = new Date()
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + i)
    return d
  })

  return (
    <div style={{ background: 'var(--card)', borderBottom: '1px solid var(--border)', padding: '6px 0 8px', flexShrink: 0 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
        {days.map((day, i) => (
          <div key={i} style={{ textAlign: 'center', fontSize: 'var(--fs-xs)', fontWeight: 600, marginBottom: 4, color: weekdayColor(day.getDay(), 'var(--text-3)') }}>{t(WEEKDAY_KEYS[day.getDay()]!)}</div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
        {days.map((day, i) => {
          const isSelected = day.toDateString() === selectedDate.toDateString()
          const isToday = day.toDateString() === today.toDateString()
          const dayProjects = getDateProjects(projects, day)
          const dayMilestones = getDateMilestones(milestones, day)
          const dots = [
            ...dayProjects.map(p => p.statusColor ?? '#9CA3AF'),
            ...dayMilestones.map(m => projectMap.get(m.projectId)?.statusColor ?? '#64748B'),
          ].slice(0, 3)
          return (
            <button key={i} onClick={() => onSelectDate(day)} style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
              padding: '2px', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
            }}>
              <span style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                width: 34, height: 34, borderRadius: '50%', fontSize: 'var(--fs-xl)',
                fontWeight: isSelected || isToday ? 600 : 400,
                background: isSelected ? 'var(--accent)' : isToday ? 'var(--accent-soft)' : 'transparent',
                color: isSelected ? 'var(--on-accent)' : weekdayColor(day.getDay(), 'var(--text)'),
              }}>
                {day.getDate()}
              </span>
              <div style={{ display: 'flex', gap: 2, height: 5, alignItems: 'center' }}>
                {dots.map((color, j) => (
                  <span key={j} style={{ width: 5, height: 5, borderRadius: '50%', background: isSelected ? 'var(--on-accent)' : color }} />
                ))}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ─── Mobile timeline view ──────────────────────────────────────────

interface MobileTimelineViewProps {
  year: number
  month: number
  projects: ProjectDto[]
  milestones: WorkspaceMilestoneDto[]
  projectMap: Map<string, ProjectDto>
  onProjectClick: (project: ProjectDto) => void
  isLoading: boolean
}

const MobileTimelineView = ({ year, month, projects, milestones, projectMap, onProjectClick, isLoading }: MobileTimelineViewProps) => {
  const t = useT()
  const monthStart = new Date(year, month, 1)
  const monthEnd = new Date(year, month + 1, 0)

  const sorted = React.useMemo(() => {
    const projectItems = projects
      .filter(project => {
        if (!project.startDate) return false
        const start = parseLocalDate(project.startDate)
        const end = project.endDate ? parseLocalDate(project.endDate) : start
        return start <= monthEnd && end >= monthStart
      })
      .map(project => ({ kind: 'project' as const, id: project.id, date: parseLocalDate(project.startDate!), project }))
    const milestoneItems = milestones
      .map(milestone => ({ milestone, range: getMilestonePointRange(milestone) }))
      .filter((item): item is { milestone: WorkspaceMilestoneDto; range: { start: Date; end: Date } } => item.range != null && item.range.start <= monthEnd && item.range.end >= monthStart)
      .map(({ milestone, range }) => ({ kind: 'milestone' as const, id: milestone.id, date: range.start, milestone, project: projectMap.get(milestone.projectId) ?? null }))
    return [...projectItems, ...milestoneItems].sort((a, b) => a.date.getTime() - b.date.getTime())
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, milestones, projectMap, year, month])

  if (isLoading) {
    return (
      <div style={{ flex: 1, overflow: 'auto', padding: '8px 0', paddingBottom: 'var(--mobile-nav-clearance)' }}>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} style={{ height: 60, margin: '0 16px 8px', borderRadius: 8, background: 'var(--card-2)' }} />
        ))}
      </div>
    )
  }

  if (sorted.length === 0) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-4)', fontSize: 'var(--fs-md)' }}>
        {t('Nothing scheduled this month')}
      </div>
    )
  }

  let lastDateLabel = ''
  return (
    <div style={{ flex: 1, overflow: 'auto', paddingBottom: 'var(--mobile-nav-clearance)' }}>
      {sorted.map((item) => {
        const _c = item.kind === 'project' ? item.project.statusColor ?? '#9CA3AF' : item.project?.statusColor ?? '#64748B'
        const completed = item.kind === 'milestone' && item.milestone.completed
        const cfg = { bg: _c + '18', bar: _c, text: _c }
        const dateStr = item.kind === 'project' ? formatDateRange(item.project.startDate, item.project.endDate) : formatMilestoneDateRange(item.milestone, t)
        const dateLabel = formatDateLabel(item.date, t)
        const showDateHeader = dateLabel !== lastDateLabel
        if (showDateHeader) lastDateLabel = dateLabel

        return (
          <React.Fragment key={`${item.kind}-${item.id}`}>
            {showDateHeader && dateLabel && (
              <div style={{
                padding: '10px 16px 4px', fontSize: 'var(--fs-sm)', fontWeight: 600,
                color: 'var(--text-3)', letterSpacing: '0.02em',
                position: 'sticky', top: 0, background: 'var(--bg)', zIndex: 1,
              }}>
                {dateLabel}
              </div>
            )}
            <button
              onClick={() => {
                if (item.project) onProjectClick(item.project)
              }}
              style={{
                width: '100%', display: 'flex', alignItems: 'center', gap: 12,
                padding: '10px 16px', border: 'none', background: 'transparent',
                borderTop: '1px solid var(--divider)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                opacity: completed ? 0.7 : 1,
              }}
            >
              {item.kind === 'project' && (
                <div style={{ width: 3, alignSelf: 'stretch', borderRadius: 2, background: cfg.bar, flexShrink: 0 }} />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.kind === 'project' ? item.project.title : formatMilestoneLabel(item.milestone, t)}
                </div>
                {dateStr && (
                  <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginTop: 2 }}>{dateStr}</div>
                )}
              </div>
              {item.kind === 'project' && <StatusChip name={item.project.statusName ?? ''} color={item.project.statusColor ?? '#9CA3AF'} />}
            </button>
          </React.Fragment>
        )
      })}
    </div>
  )
}

// ─── PC timeline view ──────────────────────────────────────────────

interface PCTimelineViewProps {
  year: number
  month: number
  projects: ProjectDto[]
  milestones?: WorkspaceMilestoneDto[]
  projectMap?: Map<string, ProjectDto>
  gcalEvents?: GcalEventDto[]
  onProjectClick: (project: ProjectDto) => void
  isLoading: boolean
}

const PCTimelineView = ({ year, month, projects, milestones = [], projectMap = new Map(), gcalEvents = [], onProjectClick, isLoading }: PCTimelineViewProps) => {
  const t = useT()
  const today = new Date()

  const timelineItems = React.useMemo(() => {
    const monthStart = new Date(year, month, 1)
    const monthEnd = new Date(year, month + 1, 0)
    const items: { date: Date; projects: ProjectDto[]; milestones: WorkspaceMilestoneDto[]; gcalEvents: GcalEventDto[] }[] = []

    // 月の全日付を生成
    const currentDate = new Date(monthStart)
    while (currentDate <= monthEnd) {
      const dateProjects = projects.filter(p => {
        if (!p.startDate) return false
        const start = parseLocalDate(p.startDate)
        const end = p.endDate ? parseLocalDate(p.endDate) : start
        const current = new Date(currentDate)
        return current >= start && current <= end
      })

      const dateGcalEvents = gcalEvents.filter(ev => {
        const start = parseLocalDate(ev.startDate)
        const end = parseLocalDate(ev.endDate)
        const current = new Date(currentDate)
        return current >= start && current <= end
      })
      const dateMilestones = getDateMilestones(milestones, currentDate)

      if (dateProjects.length > 0 || dateMilestones.length > 0 || dateGcalEvents.length > 0) {
        items.push({
          date: new Date(currentDate),
          projects: dateProjects,
          milestones: dateMilestones,
          gcalEvents: dateGcalEvents,
        })
      }

      currentDate.setDate(currentDate.getDate() + 1)
    }

    return items
  }, [projects, milestones, gcalEvents, year, month])

  if (isLoading) {
    return (
      <div style={{ flex: 1, overflow: 'auto', padding: '16px 0' }}>
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} style={{ height: 80, margin: '0 24px 12px', borderRadius: 8, background: 'var(--card-2)' }} />
        ))}
      </div>
    )
  }

  if (timelineItems.length === 0) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-4)', fontSize: 'var(--fs-lg)' }}>
        {t('Nothing scheduled this month')}
      </div>
    )
  }

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '16px 0' }}>
      {timelineItems.map((item, index) => {
        const isToday = item.date.toDateString() === today.toDateString()
        const dateLabel = formatDateLabel(item.date, t)

        return (
          <div key={index} style={{ marginBottom: 24 }}>
            {/* 日付ヘッダー */}
            <div style={{
              padding: '8px 24px', fontSize: 'var(--fs-md)', fontWeight: 600,
              color: isToday ? 'var(--accent)' : 'var(--text-3)',
              letterSpacing: '0.02em',
              position: 'sticky', top: 0, background: 'var(--bg)', zIndex: 1,
              borderBottom: '1px solid var(--border)',
            }}>
              {dateLabel}
              {isToday && (
                <span style={{
                  marginLeft: 8, fontSize: 'var(--fs-xs)', fontWeight: 600,
                  background: 'var(--accent)', color: 'var(--on-accent)',
                  padding: '2px 6px', borderRadius: 4,
                }}>
                  {t('Today')}
                </span>
              )}
            </div>

            {/* プロジェクト一覧 */}
            <div style={{ padding: '8px 24px' }}>
              {item.projects.map((p, i) => {
                const _c = p.statusColor ?? '#9CA3AF'
                const cfg = { bg: _c + '18', bar: _c, text: _c }
                const dateStr = formatDateRange(p.startDate, p.endDate)

                return (
                  <button
                    key={p.id}
                    onClick={() => onProjectClick(p)}
                    style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: 12,
                      padding: '12px 16px', border: 'none', background: 'transparent',
                      borderTop: i > 0 ? '1px solid var(--divider)' : 'none',
                      cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                      borderRadius: 6,
                      transition: 'background 0.1s',
                    }}
                    className="hover-bg"
                  >
                    <div style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: cfg.bar, flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--text)', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.title}
                      </div>
                      {dateStr && (
                        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginTop: 2 }}>{dateStr}</div>
                      )}
                      {p.memberNames.length > 0 && (
                        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-4)', marginTop: 2 }}>
                          {p.memberNames.join(', ')}
                        </div>
                      )}
                    </div>
                    <StatusChip name={p.statusName ?? ''} color={p.statusColor ?? '#9CA3AF'} />
                  </button>
                )
              })}

              {/* マイルストーン */}
              {item.milestones.map((m, i) => {
                const project = projectMap.get(m.projectId)
                const _c = project?.statusColor ?? '#64748B'
                const cfg = { bg: m.completed ? 'var(--card-2)' : _c + '12', bar: m.completed ? 'var(--text-4)' : _c, text: m.completed ? 'var(--text-4)' : _c }
                const dateStr = formatMilestoneDateRange(m, t)
                const label = formatMilestoneLabel(m, t)

                return (
                  <button
                    key={m.id}
                    onClick={() => { if (project) onProjectClick(project) }}
                    style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: 12,
                      padding: '10px 16px', border: 'none', background: 'transparent',
                      borderTop: item.projects.length > 0 || i > 0 ? '1px solid var(--divider)' : 'none',
                      cursor: project ? 'pointer' : 'default', fontFamily: 'inherit', textAlign: 'left',
                      borderRadius: 6,
                      opacity: m.completed ? 0.7 : 1,
                      transition: 'background 0.1s',
                    }}
                    className="hover-bg"
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: cfg.text, lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {label}
                      </div>
                      {dateStr && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginTop: 2 }}>{dateStr}</div>}
                    </div>
                  </button>
                )
              })}

              {/* Googleカレンダーイベント */}
              {item.gcalEvents.map((ev, i) => (
                <div
                  key={`gcal-${ev.id}-${i}`}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 12,
                    padding: '12px 16px', border: 'none', background: 'transparent',
                    borderTop: item.projects.length > 0 || i > 0 ? '1px solid var(--divider)' : 'none',
                    borderRadius: 6,
                  }}
                >
                  <div style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: ev.calendarColor ?? '#4285F4', flexShrink: 0, opacity: 0.7 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 500, color: 'var(--text-2)', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ev.title}
                    </div>
                    {ev.startTime && (
                      <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', marginTop: 2 }}>
                        {ev.startTime}{ev.endTime ? ` - ${ev.endTime}` : ''}
                      </div>
                    )}
                    {ev.calendarName && (
                      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-4)', marginTop: 2 }}>
                        {ev.calendarName}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ─── Page ──────────────────────────────────────────────────────────

function CalendarLoadNotice({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div role="alert" style={{
      marginBottom: 14, padding: '10px 14px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 8,
      color: 'var(--red-text)', fontSize: 'var(--fs-md)', border: '1px solid var(--red)', background: 'var(--red-soft)',
      ...style,
    }}>
      <Icon name="alertTriangle" size={15} />
      {children}
    </div>
  )
}

const WEEK_START_LOAD_ERROR = 'Could not load the week start. Reload and try again.'

interface PageCalendarProps {
  openPanel: (project?: ProjectDto) => void
  isMobile?: boolean
}

type CalView = 'month' | 'week' | 'timeline'

const CAL_VIEW_LABELS: Record<CalView, string> = { month: 'Month', week: 'Week', timeline: 'Timeline' }
const CAL_VIEWS: CalView[] = ['month', 'week', 'timeline']

export const PageCalendar = ({ openPanel, isMobile = false }: PageCalendarProps) => {
  const t = useT()
  const today = new Date()
  const queryClient = useQueryClient()
  const { data: me, isError: weekStartError } = useCurrentUser()
  const [weekStartsOn, setWeekStartsOn] = React.useState<CalendarWeekStart>(readStoredCalendarWeekStart)
  React.useEffect(() => {
    if (weekStartError || !isCalendarWeekStart(me?.calendarWeekStart)) return
    setWeekStartsOn(me.calendarWeekStart)
    writeStoredCalendarWeekStart(me.calendarWeekStart)
  }, [me?.calendarWeekStart, weekStartError])
  const { isAdmin: canCreateProject, isMember: canCreateMilestone } = useWorkspacePermissions()
  const canCreateOnDate = canCreateProject || canCreateMilestone
  const projectLabel = useProjectLabel()
  const [year, setYear] = React.useState(today.getFullYear())
  const [month, setMonth] = React.useState(today.getMonth())
  const [selectedDate, setSelectedDate] = React.useState<Date>(today)
  const [calView, setCalView] = React.useState<CalView>(() => {
    if (typeof window === 'undefined') return 'month'
    const saved = localStorage.getItem(STORAGE_KEYS.calendar_view)
    // calendar_view は PC/モバイル共有。timeline は PC に描画ビューが無いため、
    // モバイルで保存された timeline を PC が復元しても月グリッドにフォールバックして
    // 表示が食い違う。PC では timeline を月へクランプする
    if (saved === 'week') return 'week'
    if (saved === 'timeline' && isMobile) return 'timeline'
    return 'month'
  })
  // UI 操作・ショートカット双方で表示を永続化し、リロード後も維持する
  const setCalViewPersisted = React.useCallback((v: CalView) => {
    setCalView(v)
    localStorage.setItem(STORAGE_KEYS.calendar_view, v)
  }, [])
  const [creating, setCreating] = React.useState<{ kind: CreateKind; switchable: boolean; draft: CreateDraft } | null>(null)
  const openCreateProject = () => {
    const iso = formatISO(new Date())
    setCreating({ kind: 'project', switchable: false, draft: { title: '', description: '', startDate: iso, endDate: iso } })
  }
  /** 日付からの作成。プロジェクトは admin 以上、マイルストーンは member 以上なので、作れるものだけを出す */
  const openCreateOnDates = (start: string, end: string) => {
    if (!canCreateOnDate) return
    setCreating({
      kind: canCreateProject ? 'project' : 'milestone',
      switchable: canCreateProject && canCreateMilestone,
      draft: { title: '', description: '', startDate: start, endDate: end },
    })
  }
  const openCreateForDate = (date: Date) => {
    const iso = formatISO(date)
    openCreateOnDates(iso, iso)
  }
  const closeCreate = () => setCreating(null)
  const switchCreateTo = (kind: CreateKind) =>
    creating?.switchable ? (draft: CreateDraft) => setCreating({ kind, switchable: true, draft }) : undefined
  const [filterOpen, setFilterOpen] = React.useState(false)
  const [statusFilter, setStatusFilter] = React.useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.calendar_status_filter) ?? '[]') } catch { return [] }
  })
  const setStatusFilterPersisted = (v: string[]) => {
    setStatusFilter(v)
    localStorage.setItem(STORAGE_KEYS.calendar_status_filter, JSON.stringify(v))
  }
  const [memberFilter, setMemberFilter] = React.useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.calendar_member_filter) ?? '[]') } catch { return [] }
  })
  const setMemberFilterPersisted = (v: string[]) => {
    setMemberFilter(v)
    localStorage.setItem(STORAGE_KEYS.calendar_member_filter, JSON.stringify(v))
  }
  const filterBtnRef = React.useRef<HTMLDivElement>(null)
  const { data: projects = [], isLoading, isError: projectsError } = useQuery<ProjectDto[]>({
    queryKey: ['projects'],
    queryFn: () => fetchWithAuth('/api/projects').then(r => r.json()),
  })
  const { data: allStatuses = [] } = useQuery<ProjectStatusDto[]>({
    queryKey: ['statuses'],
    queryFn: () => fetchWithAuth('/api/projects/statuses').then(r => r.json()),
  })

  const { data: gcalStatus } = useQuery<GcalStatusDto>({
    queryKey: ['gcal-status'],
    queryFn: () => fetchWithAuth('/api/calendar/google/status').then(r => r.json()),
    staleTime: 60 * 1000,
  })
  const gcalConnected = gcalStatus?.connected ?? false

  const [hiddenGcalCalendars, setHiddenGcalCalendars] = React.useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.calendar_gcal_hidden) ?? '[]') } catch { return [] }
  })
  const setHiddenGcalCalendarsPersisted = (v: string[]) => {
    setHiddenGcalCalendars(v)
    localStorage.setItem(STORAGE_KEYS.calendar_gcal_hidden, JSON.stringify(v))
  }
  const [gcalFilterOpen, setGcalFilterOpen] = React.useState(false)
  const gcalFilterBtnRef = React.useRef<HTMLDivElement>(null)
  // 範囲（参加中 / 全体）は一覧・カンバンと共有。マイルストーンは表示中のプロジェクトに従う
  const [scope, setScope] = useProjectsScope()
  const scopeToggle = (
    <ScopeToggle
      ariaLabel={t('Project scope')}
      mineLabel={t('Joined')}
      allLabel={t('All projects')}
      value={scope}
      onChange={setScope}
    />
  )

  const { data: gcalEventsRaw = [], isError: gcalEventsError } = useQuery<GcalEventDto[]>({
    queryKey: ['gcal-events', year, month],
    queryFn: async () => {
      const res = await fetchWithAuth(`/api/calendar/google/events?year=${year}&month=${month}`)
      if (!res.ok) throw new Error(t('Could not load Google Calendar events'))
      return res.json()
    },
    staleTime: 15 * 60 * 1000,
    enabled: gcalConnected,
  })

  const { data: milestonesRaw = [], isError: milestonesError } = useQuery<WorkspaceMilestoneDto[]>({
    queryKey: WORKSPACE_MILESTONES_QUERY_KEY,
    queryFn: async () => {
      const res = await fetchWithAuth('/api/milestones')
      if (!res.ok) throw new Error(t('Could not load milestones'))
      return res.json()
    },
  })

  const gcalCalendars = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const ev of gcalEventsRaw) {
      const name = ev.calendarName ?? UNNAMED_CALENDAR
      if (!map.has(name)) map.set(name, ev.calendarColor ?? '#4285F4')
    }
    return [...map.entries()].map(([name, color]) => ({ name, color }))
  }, [gcalEventsRaw])

  const visibleGcalEvents = React.useMemo(
    () => gcalEventsRaw.filter(ev => !hiddenGcalCalendars.includes(ev.calendarName ?? UNNAMED_CALENDAR)),
    [gcalEventsRaw, hiddenGcalCalendars],
  )

  const gcalDisplayEvents = React.useMemo(
    () => (gcalConnected ? buildGcalEvents(visibleGcalEvents, year, month, weekStartsOn) : []),
    [visibleGcalEvents, year, month, gcalConnected, weekStartsOn],
  )

  const allMembers = React.useMemo(
    () => [...new Set(projects.flatMap(p => p.memberNames))].sort(),
    [projects],
  )

  const visibleProjects = React.useMemo(() => {
    let result = filterProjectsByScope(projects, scope)
    if (statusFilter.length > 0) result = result.filter(p => p.statusName != null && statusFilter.includes(p.statusName))
    if (memberFilter.length > 0) result = result.filter(p => memberFilter.some(m => p.memberNames.includes(m)))
    return result
  }, [projects, scope, statusFilter, memberFilter])

  const projectMap = React.useMemo(
    () => new Map(visibleProjects.map(project => [project.id, project])),
    [visibleProjects],
  )

  const visibleMilestones = React.useMemo(
    () => milestonesRaw.filter(m => projectMap.has(m.projectId)),
    [milestonesRaw, projectMap],
  )

  const events = React.useMemo(
    () => buildEvents(visibleProjects, year, month, weekStartsOn),
    [visibleProjects, year, month, weekStartsOn],
  )

  const milestoneEvents = React.useMemo(
    () => buildMilestoneEvents(visibleMilestones, projectMap, year, month, weekStartsOn),
    [visibleMilestones, projectMap, year, month, weekStartsOn],
  )

  const weekStart = getWeekStart(selectedDate, weekStartsOn)

  const weekEvents = React.useMemo(
    () => buildWeekEvents(visibleProjects, weekStart),
    [visibleProjects, weekStart],
  )

  const milestoneWeekEvents = React.useMemo(
    () => buildMilestoneWeekEvents(visibleMilestones, projectMap, weekStart),
    [visibleMilestones, projectMap, weekStart],
  )

  const openMilestoneProject = React.useCallback((milestone: WorkspaceMilestoneDto) => {
    const project = projectMap.get(milestone.projectId)
    if (project) openPanel(project)
  }, [openPanel, projectMap])

  const gcalWeekDisplayEvents = React.useMemo(
    () => (gcalConnected ? buildGcalWeekEvents(visibleGcalEvents.filter(ev => ev.isAllDay), weekStart) : []),
    [visibleGcalEvents, weekStart, gcalConnected],
  )

  const gcalTimedEvents = React.useMemo(
    () => (gcalConnected ? buildGcalTimedEvents(visibleGcalEvents, weekStart) : []),
    [visibleGcalEvents, weekStart, gcalConnected],
  )

  const goToday = () => {
    setYear(today.getFullYear())
    setMonth(today.getMonth())
    setSelectedDate(today)
  }
  const goPrev = () => {
    if (calView === 'week') {
      setSelectedDate(d => { const n = new Date(d); n.setDate(n.getDate() - 7); return n })
    } else {
      if (month === 0) { setYear(y => y - 1); setMonth(11) }
      else setMonth(m => m - 1)
    }
  }
  const goNext = () => {
    if (calView === 'week') {
      setSelectedDate(d => { const n = new Date(d); n.setDate(n.getDate() + 7); return n })
    } else {
      if (month === 11) { setYear(y => y + 1); setMonth(0) }
      else setMonth(m => m + 1)
    }
  }

  // グローバルショートカット（⌥M/W 表示・⌥←→ 期間・⌥T 今日・⌥N 作成・⌥F フィルタ）
  useCommand('calendar.month', () => setCalViewPersisted('month'))
  useCommand('calendar.week', () => setCalViewPersisted('week'))
  useCommand('calendar.prevPeriod', () => goPrev())
  useCommand('calendar.nextPeriod', () => goNext())
  useCommand('calendar.today', () => goToday())
  useCommand('ctx.filter', () => setFilterOpen(o => !o))
  useCommand('ctx.create', () => {
    if (!canCreateProject) return
    openCreateProject()
  })

  const isCurrentPeriod = calView === 'week'
    ? weekStart.toDateString() === getWeekStart(today, weekStartsOn).toDateString()
    : year === today.getFullYear() && month === today.getMonth()

  const shiftMonth = (step: -1 | 1) => {
    if (step < 0) goPrev()
    else goNext()
  }
  const pcPageRef = React.useRef<HTMLDivElement>(null)
  useMonthWheelNavigation(pcPageRef, shiftMonth, !isMobile && calView === 'month')

  const periodLabel = calView === 'week' ? formatWeekRange(weekStart, t) : formatYM(year, month, t)

  const createMilestoneModal = creating?.kind === 'milestone' && (
    <CreateMilestoneOnDateModal
      projects={projects}
      projectsLoading={isLoading}
      projectsError={projectsError}
      initialDraft={creating.draft}
      onSwitchToProject={switchCreateTo('project')}
      onClose={closeCreate}
      onCreated={() => toast.success(t('Milestone created'))}
    />
  )

  // ── Mobile layout ──────────────────────────────────────────────
  if (isMobile) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, background: 'var(--bg)', paddingBottom: 'var(--mobile-nav-h)' }}>
        {creating?.kind === 'project' && (
          <CreateProjectSheet
            onClose={closeCreate}
            onCreated={() => {
              closeCreate()
              void queryClient.invalidateQueries({ queryKey: chatQueryKeys.projectChannels })
            }}
            initialDraft={creating.draft}
            onSwitchToMilestone={switchCreateTo('milestone')}
          />
        )}
        {createMilestoneModal}
        <MobileHeader
          title={t('Calendar')}
          right={
            <div style={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {!isCurrentPeriod && (
                <button
                  onClick={goToday}
                  className="btn btn-sm" style={{ color: 'var(--accent-text)', marginRight: 4 }}
                >
                  {t('Today')}
                </button>
              )}
              <button
                onClick={goPrev}
                style={{ width: 30, height: 30, border: 'none', background: 'transparent', color: 'var(--text-2)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8 }}
              >
                <Icon name="chevLeft" size={16} />
              </button>
              <span style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text-2)', minWidth: calView === 'week' ? 100 : 72, textAlign: 'center' }}>
                {periodLabel}
              </span>
              <button
                onClick={goNext}
                style={{ width: 30, height: 30, border: 'none', background: 'transparent', color: 'var(--text-2)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8 }}
              >
                <Icon name="chevRight" size={16} />
              </button>
            </div>
          }
        />
        <div style={{ display: 'flex', background: 'var(--card)', borderBottom: '1px solid var(--border)' }}>
          {CAL_VIEWS.map(v => (
            <button
              key={v}
              onClick={() => setCalViewPersisted(v)}
              style={{
                flex: 1, padding: '8px 4px', border: 'none', background: 'transparent',
                fontSize: 'var(--fs-md)', fontWeight: calView === v ? 600 : 500,
                color: calView === v ? 'var(--accent)' : 'var(--text-3)',
                borderBottom: `2px solid ${calView === v ? 'var(--accent)' : 'transparent'}`,
                cursor: 'pointer', fontFamily: 'inherit', transition: 'color .12s',
              }}
            >
              {t(CAL_VIEW_LABELS[v])}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: '6px 12px', background: 'var(--card)', borderBottom: '1px solid var(--border)' }}>
          {scopeToggle}
        </div>
        {weekStartError && (
          <CalendarLoadNotice style={{ margin: '8px 12px 0' }}>
            {t(WEEK_START_LOAD_ERROR)}
          </CalendarLoadNotice>
        )}
        {calView === 'month' && (
          <MobileCalendarGrid
            year={year}
            month={month}
            weekStartsOn={weekStartsOn}
            events={events}
            milestoneEvents={milestoneEvents}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            onProjectClick={openPanel}
            onMonthStep={shiftMonth}
            {...(canCreateOnDate ? { onCreateDate: openCreateForDate } : {})}
          />
        )}
        {calView === 'week' && (
          <>
            <MobileWeekStrip
              weekStart={weekStart}
              projects={visibleProjects}
              milestones={visibleMilestones}
              projectMap={projectMap}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
            />
            <MobileDayEvents
              date={selectedDate}
              projects={visibleProjects}
              milestones={visibleMilestones}
              projectMap={projectMap}
              onProjectClick={openPanel}
              isLoading={isLoading}
              {...(canCreateOnDate ? { onCreateDate: openCreateForDate } : {})}
            />
          </>
        )}
        {calView === 'timeline' && (
          <MobileTimelineView
            year={year}
            month={month}
            projects={visibleProjects}
            milestones={visibleMilestones}
            projectMap={projectMap}
            onProjectClick={openPanel}
            isLoading={isLoading}
          />
        )}
      </div>
    )
  }

  // ── PC layout ──────────────────────────────────────────────────
  return (
    <div ref={pcPageRef} style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, padding: '12px 24px 20px', overflow: 'hidden' }}>
      {creating?.kind === 'project' && (
        <CreateProjectModal
          onClose={closeCreate}
          onCreated={(p) => {
            queryClient.setQueryData<ProjectDto[]>(['projects'], prev => [...(prev ?? []), p])
            closeCreate()
          }}
          initialDraft={creating.draft}
            onSwitchToMilestone={switchCreateTo('milestone')}
        />
      )}
      {createMilestoneModal}
      {/* Toolbar */}
      <PageToolbar
        inset
        style={{ marginBottom: 20 }}
        left={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              className="btn"
              style={{ opacity: isCurrentPeriod ? 0.5 : 1 }}
              onClick={goToday}
              disabled={isCurrentPeriod}
            >
              {t('Today')}
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <button className="btn btn-ghost" aria-label={t('Previous period')} style={{ width: 34, padding: 0, justifyContent: 'center' }} onClick={goPrev}>
                <Icon name="chevLeft" size={15} />
              </button>
              <button className="btn btn-ghost" aria-label={t('Next period')} style={{ width: 34, padding: 0, justifyContent: 'center' }} onClick={goNext}>
                <Icon name="chevRight" size={15} />
              </button>
            </div>
            <span style={{ fontSize: 'var(--fs-xl)', fontWeight: 600, color: 'var(--text)', padding: '0 4px', whiteSpace: 'nowrap' }}>
              {periodLabel}
            </span>
          </div>
        }
        right={
          <>
            <SegmentedControl
              options={[
                { id: 'month',    label: t('Month') },
                { id: 'week',     label: t('Week') },
                { id: 'timeline', label: t('Timeline') },
              ]}
              value={calView}
              onChange={(v) => setCalViewPersisted(v as CalView)}
            />
            {gcalConnected && gcalCalendars.length > 0 && (
              <div ref={gcalFilterBtnRef} style={{ position: 'relative' }}>
                <button
                  className="btn"
                  onClick={() => setGcalFilterOpen(o => !o)}
                  title={t('Toggle Google Calendar')}
                  style={hiddenGcalCalendars.length > 0 ? { opacity: 0.6 } : { borderColor: 'var(--accent)', color: 'var(--accent-text)', background: 'var(--accent-soft)' }}
                >
                  <Icon name={hiddenGcalCalendars.length < gcalCalendars.length ? 'eye' : 'eye-off'} size={13} /> {t('Google Calendar')}
                </button>
                {gcalFilterOpen && (
                  <GcalCalendarPopover
                    containerRef={gcalFilterBtnRef}
                    calendars={gcalCalendars}
                    hidden={hiddenGcalCalendars}
                    onChange={setHiddenGcalCalendarsPersisted}
                    onClose={() => setGcalFilterOpen(false)}
                  />
                )}
              </div>
            )}
            {scopeToggle}
            <div ref={filterBtnRef} style={{ position: 'relative' }}>
              <button
                className="btn"
                onClick={() => setFilterOpen(o => !o)}
                style={(statusFilter.length + memberFilter.length) > 0 ? { borderColor: 'var(--accent)', color: 'var(--accent-text)', background: 'var(--accent-soft)' } : {}}
              >
                <Icon name="filter" size={13} /> {t('Filter')}
                {(statusFilter.length + memberFilter.length) > 0 && (
                  <span style={{ marginLeft: 4, background: 'var(--accent)', color: 'var(--on-accent)', borderRadius: 999, fontSize: 'var(--fs-2xs)', fontWeight: 600, padding: '1px 5px' }}>
                    {statusFilter.length + memberFilter.length}
                  </span>
                )}
              </button>
              {filterOpen && (
                <FilterPopover
                  containerRef={filterBtnRef}
                  allStatuses={allStatuses} selected={statusFilter} onChange={setStatusFilterPersisted}
                  allMembers={allMembers} selectedMembers={memberFilter} onChangeMembers={setMemberFilterPersisted}
                  onClose={() => setFilterOpen(false)}
                />
              )}
            </div>
            <button className="btn btn-primary" disabled={!canCreateProject}
              title={canCreateProject ? undefined : t('Creating a {label} requires an admin or owner', { label: projectLabel })}
              onClick={openCreateProject}>
              <Icon name="plus" size={13} /> {t('New {label}', { label: projectLabel })}
            </button>
          </>
        }
      />

      {weekStartError && (
        <CalendarLoadNotice>{t(WEEK_START_LOAD_ERROR)}</CalendarLoadNotice>
      )}
      {gcalEventsError && (
        <CalendarLoadNotice>
          {t('Could not load Google Calendar events. Reload and try again.')}
        </CalendarLoadNotice>
      )}
      {milestonesError && (
        <CalendarLoadNotice>
          {t('Could not load milestones. Reload and try again.')}
        </CalendarLoadNotice>
      )}

      {/* Calendar grid */}
      <div className="card" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
        {calView === 'week' ? (
          <CalendarWeekGrid
            weekStart={weekStart}
            events={weekEvents}
            gcalEvents={gcalWeekDisplayEvents}
            milestoneEvents={milestoneWeekEvents}
            timedEvents={gcalTimedEvents}
            onEventClick={openPanel}
            onMilestoneClick={openMilestoneProject}
            onDateSelect={openCreateOnDates}
            isLoading={isLoading}
          />
        ) : calView === 'timeline' ? (
          <PCTimelineView
            year={year}
            month={month}
            projects={visibleProjects}
            milestones={visibleMilestones}
            projectMap={projectMap}
            gcalEvents={visibleGcalEvents}
            onProjectClick={openPanel}
            isLoading={isLoading}
          />
        ) : (
          <CalendarGrid
            year={year}
            month={month}
            weekStartsOn={weekStartsOn}
            events={events}
            gcalEvents={gcalDisplayEvents}
            milestoneEvents={milestoneEvents}
            onEventClick={openPanel}
            onMilestoneClick={openMilestoneProject}
            onDateSelect={openCreateOnDates}
            isLoading={isLoading}
          />
        )}
      </div>

      {/* Legend */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 12, fontSize: 'var(--fs-sm)', color: 'var(--text-3)' }}>
        {allStatuses.map(s => (
          <span key={s.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 12, height: 12, borderRadius: 3, background: s.color + '18', borderLeft: `2px solid ${s.color}` }} />
            {s.name}
          </span>
        ))}
        {!isLoading && projects.length > 0 && (
          <span style={{ marginLeft: 'auto', color: 'var(--text-4)' }}>
            {t('{count} projects have dates', { count: projects.filter(p => p.startDate).length })}
          </span>
        )}
      </div>
    </div>
  )
}
