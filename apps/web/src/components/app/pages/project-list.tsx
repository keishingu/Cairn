'use client'

import React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { chatQueryKeys } from '@/lib/chat/client'
import { Icon, AvatarStack, StatusChip, MountainPhoto, Fab, MOBILE_FAB_LIST_PADDING, ArchivedBadge, ARCHIVED_OPACITY } from '../primitives'
import type { ProjectDto } from '@/app/api/projects/route'
import { MobileHeader } from '../mobile/header'
import { CreateProjectSheet } from '../mobile/create-project-sheet'
import { PageToolbar, SegmentedControl, ScopeToggle } from './page-toolbar'
import { useProjectsScope, filterProjectsByScope } from '@/hooks/use-projects-scope'
import { useProjectLabel } from '@/lib/use-workspace-settings'
import { STORAGE_KEYS } from '@/lib/storage-keys'
import { CreateProjectModal } from './create-project-modal'
import { ProfileAttributeBadges } from '../profile-attribute-badges'
import { FilterPopover } from './filter-popover'
import { useWorkspacePermissions } from '@/hooks/use-current-user'
import { useListSelection } from '@/hooks/use-list-selection'
import { useProjects } from '@/hooks/use-projects'
import { useProjectStatuses } from '@/hooks/use-project-statuses'
import { useCommand } from '@/lib/command-registry'
import { useT } from '@/components/locale-provider'

// ─── Main component ───────────────────────────────────────────────
interface ProjectListViewProps {
  openPanel?: (project?: ProjectDto) => void
  isMobile?: boolean
  externalSearch?: string
}

function formatDates(start: string | null, end: string | null): string {
  if (!start) return '—'
  const fmt = (d: string) => {
    const [, m, day] = d.split('-')
    return `${Number(m)}/${Number(day)}`
  }
  return end && end !== start ? `${fmt(start)}–${fmt(end)}` : fmt(start)
}

function LatestMessagePreview({ message }: { message: ProjectDto['latestMessage'] }) {
  const t = useT()
  const content = message?.content || t('(Attachment)')
  const text = message ? `${message.senderName}: ${content}` : t('No messages yet')
  return (
    <div title={text} style={{ fontSize: 'var(--fs-sm)', lineHeight: '18px', color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {message ? <><span style={{ fontWeight: 600, color: 'var(--text-2)' }}>{message.senderName}: </span>{content}</> : text}
    </div>
  )
}

export const ProjectListView = ({ openPanel, isMobile, externalSearch }: ProjectListViewProps) => {
  const t = useT()
  const queryClient = useQueryClient()
  const projectLabel = useProjectLabel()
  const { isAdmin: canCreateProject } = useWorkspacePermissions()
  const { data: projects = [], isLoading, isError } = useProjects()
  const [view, setView] = React.useState<'grid' | 'table'>(() => {
    if (typeof window === 'undefined') return 'grid'
    const saved = localStorage.getItem(STORAGE_KEYS.projects_list_view)
    return (saved === 'grid' || saved === 'table') ? saved : 'grid'
  })
  const setViewPersisted = (v: 'grid' | 'table') => {
    setView(v)
    localStorage.setItem(STORAGE_KEYS.projects_list_view, v)
  }
  type SortKey = 'title' | 'status' | 'date' | 'progress'
  type SortDir = 'asc' | 'desc'
  const [tableSort, setTableSort] = React.useState<{ key: SortKey; dir: SortDir }>(() => {
    if (typeof window === 'undefined') return { key: 'title', dir: 'asc' }
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.projects_table_sort) ?? 'null')
      if (saved && ['title','status','date','progress'].includes(saved.key) && ['asc','desc'].includes(saved.dir)) return saved
    } catch { /* ignore */ }
    return { key: 'title', dir: 'asc' }
  })
  const setTableSortPersisted = (key: SortKey) => {
    setTableSort(prev => {
      const next = prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' as SortDir : 'asc' as SortDir } : { key, dir: 'asc' as SortDir }
      localStorage.setItem(STORAGE_KEYS.projects_table_sort, JSON.stringify(next))
      return next
    })
  }
  // 範囲（参加中 / 全体）は一覧・カレンダー・カンバンで共有する。旧「参加中」タブの移行はフック側で先に行う
  const [scope, setScope] = useProjectsScope()
  const [filter, setFilterState] = React.useState<string>(() => {
    if (typeof window === 'undefined') return 'all'
    const saved = localStorage.getItem(STORAGE_KEYS.projects_filter) ?? 'all'
    // 旧 ID（owned）を主催の意味に合わせて移行。参加中タブは範囲トグルに統合済み
    if (saved === 'owned') return 'hosting'
    return ['all', 'hosting', 'active', 'archived'].includes(saved) ? saved : 'all'
  })
  const setFilter = (f: string) => {
    setFilterState(f)
    localStorage.setItem(STORAGE_KEYS.projects_filter, f)
  }
  const [showCreate, setShowCreate] = React.useState(false)
  const [filterOpen, setFilterOpen] = React.useState(false)
  const { data: allStatuses = [] } = useProjectStatuses()
  const [statusFilter, setStatusFilter] = React.useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.projects_status_filter) ?? '[]') } catch { return [] }
  })
  const setStatusFilterPersisted = (v: string[]) => {
    setStatusFilter(v)
    localStorage.setItem(STORAGE_KEYS.projects_status_filter, JSON.stringify(v))
  }
  const [memberFilter, setMemberFilter] = React.useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.projects_member_filter) ?? '[]') } catch { return [] }
  })
  const setMemberFilterPersisted = (v: string[]) => {
    setMemberFilter(v)
    localStorage.setItem(STORAGE_KEYS.projects_member_filter, JSON.stringify(v))
  }
  const filterBtnRef = React.useRef<HTMLDivElement>(null)
  const [search, setSearch] = React.useState('')
  const [mobileSearchOpen, setMobileSearchOpen] = React.useState(false)
  const searchInputRef = React.useRef<HTMLInputElement>(null)

  // ⌥N 新規 / ⌥F フィルタ / ⌥G ⌥T ビュー切替（検索フォーカスは TopBarSearch が担当）
  useCommand('ctx.create', () => { if (canCreateProject) setShowCreate(true) })
  useCommand('ctx.filter', () => setFilterOpen(o => !o))
  useCommand('projects.viewGrid', () => setViewPersisted('grid'))
  useCommand('projects.viewTable', () => setViewPersisted('table'))

  const handleCreated = (project: ProjectDto) => {
    queryClient.setQueryData<ProjectDto[]>(['projects'], prev => [...(prev ?? []), project])
    void queryClient.invalidateQueries({ queryKey: chatQueryKeys.projectChannels })
  }

  const scopedProjects = React.useMemo(() => filterProjectsByScope(projects, scope), [projects, scope])

  const counts = {
    all:      scopedProjects.filter(p => !p.archived).length,
    hosting:  scopedProjects.filter(p => p.isHosting && !p.archived).length,
    active:   scopedProjects.filter(p => !p.archived).length,
    archived: scopedProjects.filter(p => p.archived).length,
  }

  const filterTabs = [
    { id: 'all',      label: t('All'),         n: counts.all },
    { id: 'hosting',  label: t('Hosting'),     n: counts.hosting },
    { id: 'active',   label: t('In progress'), n: counts.active },
    { id: 'archived', label: t('Archive'),     n: counts.archived },
  ]

  // ⌥[ / ⌥]: フィルタタブ切替
  const cycleFilterTab = (dir: 'prev' | 'next') => {
    const idx = filterTabs.findIndex(f => f.id === filter)
    const next = dir === 'next'
      ? (idx + 1) % filterTabs.length
      : (idx - 1 + filterTabs.length) % filterTabs.length
    setFilter(filterTabs[next]!.id)
  }
  useCommand('ctx.filterTabPrev', () => cycleFilterTab('prev'))
  useCommand('ctx.filterTabNext', () => cycleFilterTab('next'))

  const tabFiltered = React.useMemo(() => {
    switch (filter) {
      case 'hosting':  return scopedProjects.filter(p => p.isHosting && !p.archived)
      case 'active':   return scopedProjects.filter(p => !p.archived)
      case 'archived': return scopedProjects.filter(p => p.archived)
      default:         return scopedProjects.filter(p => !p.archived)
    }
  }, [scopedProjects, filter])

  const allMembers = React.useMemo(
    () => [...new Set(projects.flatMap(p => p.memberNames))].sort(),
    [projects],
  )

  const effectiveSearch = isMobile ? search : (externalSearch ?? search)
  const isSearching = effectiveSearch.trim().length > 0

  const filteredProjects = React.useMemo(() => {
    const q = effectiveSearch.trim().toLowerCase()
    // 検索はタブ・フィルターを無視するが、画面に出ている「参加中／全体」の範囲には従う
    if (q) return scopedProjects.filter(p => p.title.toLowerCase().includes(q))
    let result = tabFiltered
    if (statusFilter.length > 0) result = result.filter(p => p.statusName !== null && statusFilter.includes(p.statusName))
    if (memberFilter.length > 0) result = result.filter(p => memberFilter.some(m => p.memberNames.includes(m)))
    return result
  }, [tabFiltered, statusFilter, memberFilter, effectiveSearch, scopedProjects])

  const sortedProjects = React.useMemo(() => {
    if (view !== 'table') return filteredProjects
    const { key, dir } = tableSort
    return [...filteredProjects].sort((a, b) => {
      let cmp = 0
      if (key === 'title') {
        cmp = a.title.localeCompare(b.title, 'ja')
      } else if (key === 'status') {
        cmp = (a.statusName ?? '').localeCompare(b.statusName ?? '', 'ja')
      } else if (key === 'date') {
        cmp = (a.startDate ?? '').localeCompare(b.startDate ?? '')
      } else if (key === 'progress') {
        const ap = a.taskCount > 0 ? a.completedTaskCount / a.taskCount : 0
        const bp = b.taskCount > 0 ? b.completedTaskCount / b.taskCount : 0
        cmp = ap - bp
      }
      return dir === 'asc' ? cmp : -cmp
    })
  }, [filteredProjects, view, tableSort])

  // 矢印選択・Enter は実際に描画している並び（sortedProjects）を対象にする
  const { selectedIndex: navIdx, setSelectedIndex: setNavIdx } = useListSelection({
    count: sortedProjects.length,
    onEnter: React.useCallback((idx: number) => { openPanel?.(sortedProjects[idx]!) }, [sortedProjects, openPanel]),
  })

  // フィルタ変更で選択をリセット
  React.useEffect(() => { setNavIdx(-1) }, [filter, scope, statusFilter, memberFilter, effectiveSearch, setNavIdx])

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
      {/* Create modal/sheet */}
      {showCreate && (
        isMobile
          ? <CreateProjectSheet onClose={() => setShowCreate(false)} onCreated={(p) => { handleCreated(p); openPanel?.(p) }}/>
          : <CreateProjectModal onClose={() => setShowCreate(false)} onCreated={handleCreated}/>
      )}

      {/* Mobile header */}
      {isMobile && (
        <>
          <MobileHeader
            title={t('Project list')}
            right={
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  onClick={() => { setMobileSearchOpen(o => !o); setTimeout(() => searchInputRef.current?.focus(), 50) }}
                  style={{ border: 'none', background: mobileSearchOpen ? 'var(--card-hover)' : 'transparent', borderRadius: 8, color: mobileSearchOpen ? 'var(--accent)' : 'var(--text-3)', cursor: 'pointer', padding: 4 }}
                >
                  <Icon name="search" size={20}/>
                </button>
              </div>
            }
          />
          {mobileSearchOpen && (
            <div style={{ padding: '8px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8, background: 'var(--card)', flexShrink: 0 }}>
              <Icon name="search" size={14} color="var(--text-3)"/>
              <input
                ref={searchInputRef}
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t('Search all projects, including archived…')}
                style={{ flex: 1, fontSize: 'var(--fs-md)', background: 'transparent', border: 'none', outline: 'none', color: 'var(--text)', caretColor: 'var(--accent)' }}
                onKeyDown={e => { if (e.key === 'Escape') { setMobileSearchOpen(false); setSearch('') } }}
              />
              {search && (
                <button onClick={() => setSearch('')} style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', color: 'var(--text-4)' }}>
                  <Icon name="close" size={12}/>
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Toolbar */}
      <PageToolbar
        style={{
          borderBottom: '1px solid var(--border)',
          flexShrink: 0,
          ...(isMobile ? { padding: '10px 16px' } : {}),
        }}
        left={
          <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 6 : 0, opacity: isSearching ? 0.4 : 1, pointerEvents: isSearching ? 'none' : undefined, transition: 'opacity .15s' }}>
            {filterTabs.map(f => (
              <button key={f.id} onClick={() => setFilter(f.id)} style={isMobile ? {
                padding: '6px 14px', borderRadius: 999, border: 'none', flexShrink: 0,
                background: filter === f.id ? 'var(--accent)' : 'var(--card-2)',
                color: filter === f.id ? 'var(--on-accent)' : 'var(--text-3)',
                fontSize: 'var(--fs-md)', fontWeight: filter === f.id ? 600 : 500,
                cursor: 'pointer', fontFamily: 'inherit',
              } : {
                height: 34, padding: '0 14px', border: 'none', background: 'transparent',
                color: filter === f.id ? 'var(--text)' : 'var(--text-3)',
                fontSize: 'var(--fs-md)', fontWeight: filter === f.id ? 600 : 500,
                cursor: 'pointer', fontFamily: 'inherit',
                borderBottom: filter === f.id ? '2px solid var(--accent)' : '2px solid transparent',
                marginBottom: -1,
                display: 'inline-flex', alignItems: 'center', gap: 6,
                whiteSpace: 'nowrap',
              }}>
                {f.label}
                {!isMobile && <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-4)', fontWeight: 600 }}>{f.n}</span>}
              </button>
            ))}
          </div>
        }
        right={isMobile ? (
          <ScopeToggle
            ariaLabel={t('Project scope')}
            mineLabel={t('Joined')}
            allLabel={t('All projects')}
            value={scope}
            onChange={setScope}
          />
        ) : (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <SegmentedControl
              options={[
                { id: 'grid',  label: t('Cards'),   icon: <Icon name="kanban" size={12}/> },
                { id: 'table', label: t('Table'), icon: <Icon name="list"   size={12}/> },
              ]}
              value={view}
              onChange={(v) => setViewPersisted(v as 'grid' | 'table')}
            />
            <ScopeToggle
              ariaLabel={t('Project scope')}
              mineLabel={t('Joined')}
              allLabel={t('All projects')}
              value={scope}
              onChange={setScope}
            />
            <div ref={filterBtnRef} style={{ position: 'relative' }}>
              <button
                className="btn"
                onClick={() => setFilterOpen(o => !o)}
                style={(statusFilter.length + memberFilter.length) > 0 ? { borderColor: 'var(--accent)', color: 'var(--accent-text)', background: 'var(--accent-soft)' } : {}}
              >
                <Icon name="filter" size={13}/> {t('Filter')}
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
            <button
              className="btn btn-primary"
              onClick={() => setShowCreate(true)}
              disabled={!canCreateProject}
              title={canCreateProject ? undefined : t('Creating a {label} requires an admin or owner', { label: projectLabel })}
              style={canCreateProject ? {} : { opacity: 0.5, cursor: 'not-allowed' }}
            >
              <Icon name="plus" size={13}/> {t('New {label}', { label: projectLabel })}
            </button>
          </div>
        )}
      />

      {/* Content */}
      <div style={{
        flex: 1, overflow: 'auto',
        padding: isMobile ? '12px 16px' : '20px 24px',
        paddingBottom: isMobile ? MOBILE_FAB_LIST_PADDING : undefined,
      }}>
        {isLoading ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)', fontSize: 'var(--fs-md)' }}>{t('Loading...')}</div>
        ) : isError ? (
          <div role="alert" style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)', fontSize: 'var(--fs-md)' }}>{t('Could not load projects. Please reload.')}</div>
        ) : filteredProjects.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)', fontSize: 'var(--fs-md)' }}>{t('No projects found')}</div>
        ) : view === 'table' && !isMobile ? (
          /* PC table view */
          <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
            <div style={{ minWidth: 796 }}>
            <div className="section-label" style={{ display: 'grid', gridTemplateColumns: '24px minmax(200px, 1fr) 120px 120px 120px 100px', gap: 16, padding: '10px 16px', borderBottom: '1px solid var(--border)' }}>
              <span/>
              {(['title','status','date'] as SortKey[]).map((col) => {
                const labels: Record<SortKey, string> = { title: t('Projects'), status: t('Status'), date: t('Schedule'), progress: t('Progress') }
                const active = tableSort.key === col
                return (
                  <button key={col} onClick={() => setTableSortPersisted(col)} style={{
                    background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                    fontSize: 'var(--fs-sm)', fontWeight: 500,
                    color: active ? 'var(--text)' : 'var(--text-3)',
                    display: 'inline-flex', alignItems: 'center', gap: 3, fontFamily: 'inherit',
                  }}>
                    {labels[col]}
                    <span style={{ fontSize: 'var(--fs-2xs)', opacity: active ? 1 : 0.35 }}>{active ? (tableSort.dir === 'asc' ? '▲' : '▼') : '▲'}</span>
                  </button>
                )
              })}
              <span>{t('Members')}</span>
              {(() => {
                const col: SortKey = 'progress'
                const active = tableSort.key === col
                return (
                  <button onClick={() => setTableSortPersisted(col)} style={{
                    background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                    fontSize: 'var(--fs-sm)', fontWeight: 500,
                    color: active ? 'var(--text)' : 'var(--text-3)',
                    display: 'inline-flex', alignItems: 'center', gap: 3, fontFamily: 'inherit',
                  }}>
                    {t('Progress')}
                    <span style={{ fontSize: 'var(--fs-2xs)', opacity: active ? 1 : 0.35 }}>{active ? (tableSort.dir === 'asc' ? '▲' : '▼') : '▲'}</span>
                  </button>
                )
              })()}
            </div>
            {sortedProjects.map((p, i) => {
              const accent = p.statusColor ?? 'var(--text-3)'
              const progress = p.taskCount > 0 ? Math.round((p.completedTaskCount / p.taskCount) * 100) : 0
              const selected = i === navIdx
              return (
                <div key={p.id} data-list-index={i} onClick={() => openPanel?.(p)} style={{
                  display: 'grid', gridTemplateColumns: '24px minmax(200px, 1fr) 120px 120px 120px 100px',
                  gap: 16, padding: '12px 16px', borderBottom: i < sortedProjects.length - 1 ? '1px solid var(--divider)' : 'none',
                  alignItems: 'center', cursor: 'pointer',
                  opacity: p.archived ? ARCHIVED_OPACITY : 1,
                  background: selected ? 'var(--accent-soft)' : 'transparent',
                }}
                  onMouseEnter={e => (e.currentTarget as HTMLElement).style.background = selected ? 'var(--accent-soft)' : 'var(--card-2)'}
                  onMouseLeave={e => (e.currentTarget as HTMLElement).style.background = selected ? 'var(--accent-soft)' : 'transparent'}
                >
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: accent }}/>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.title}</div>
                    <ProfileAttributeBadges attributes={p.tags} compact/>
                  </div>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <StatusChip name={p.statusName ?? ''} color={p.statusColor ?? '#9CA3AF'}/>
                    {isSearching && p.archived && <ArchivedBadge/>}
                  </div>
                  <span style={{ fontSize: 'var(--fs-md)', color: 'var(--text-3)' }}>{formatDates(p.startDate, p.endDate)}</span>
                  <AvatarStack names={p.memberNames} urls={p.memberAvatarUrls} size={22}/>
                  <div style={{ height: 6, borderRadius: 3, background: 'var(--divider)', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${progress}%`, background: accent, borderRadius: 3 }}/>
                  </div>
                </div>
              )
            })}
            </div>
          </div>
        ) : (
          /* Grid (PC) / List with cover photos (mobile) */
          <div style={{
            display: isMobile ? 'flex' : 'grid',
            flexDirection: 'column',
            gridTemplateColumns: isMobile ? undefined : 'repeat(auto-fill, minmax(280px, 1fr))',
            gap: isMobile ? 10 : 16,
          }}>
            {filteredProjects.map((p, i) => {
              if (isMobile) {
                return (
                  <div key={p.id} onClick={() => openPanel?.(p)} style={{
                    background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14,
                    overflow: 'hidden', cursor: 'pointer',
                    display: 'flex', alignItems: 'stretch',
                    opacity: p.archived ? ARCHIVED_OPACITY : 1,
                  }}>
                    {/* Cover photo thumbnail */}
                    <div style={{ width: 88, flexShrink: 0, position: 'relative' }}>
                      <div style={{ position: 'absolute', inset: 0 }}>
                        {p.coverPhotoUrl
                          ? <img src={p.coverPhotoUrl} alt="" width={88} height={88} style={{ width: 88, height: '100%', objectFit: 'cover', display: 'block' }}/>
                          : <MountainPhoto idx={p.coverPhotoIdx} height="100%" imageWidth={88} flat radius={0}/>
                        }
                      </div>
                    </div>
                    {/* Content */}
                    <div style={{ flex: 1, minWidth: 0, padding: '12px 14px' }}>
                      <div style={{ fontSize: 'var(--fs-xl)', fontWeight: 600, color: 'var(--text)', marginBottom: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.title}
                      </div>
                      <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginBottom: 8 }}>
                        {formatDates(p.startDate, p.endDate)}
                      </div>
                      {p.tags.length > 0 && <div style={{ marginBottom: 8 }}><ProfileAttributeBadges attributes={p.tags} compact/></div>}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <StatusChip name={p.statusName ?? ''} color={p.statusColor ?? '#9CA3AF'}/>
                        {isSearching && p.archived && <ArchivedBadge/>}
                        <AvatarStack names={p.memberNames} urls={p.memberAvatarUrls} size={20}/>
                        <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginLeft: 2 }}>{t('{count} people', { count: p.memberCount })}</span>
                      </div>
                      <div style={{ marginTop: 8 }}><LatestMessagePreview message={p.latestMessage}/></div>
                    </div>
                  </div>
                )
              }

              return (
                <div key={p.id} data-list-index={i} onClick={() => openPanel?.(p)} style={{
                  background: 'var(--card)', borderRadius: 12,
                  overflow: 'hidden', cursor: 'pointer', boxShadow: 'var(--shadow-sm)',
                  transition: 'transform .15s, box-shadow .15s',
                  opacity: p.archived ? ARCHIVED_OPACITY : 1,
                  border: i === navIdx ? '1.5px solid var(--accent)' : '1px solid var(--border)',
                }}
                  onMouseEnter={e => { (e.currentTarget as HTMLElement).style.transform = 'translateY(-2px)'; (e.currentTarget as HTMLElement).style.boxShadow = 'var(--shadow-md)' }}
                  onMouseLeave={e => { (e.currentTarget as HTMLElement).style.transform = 'translateY(0)'; (e.currentTarget as HTMLElement).style.boxShadow = 'var(--shadow-sm)' }}
                >
                  <div style={{ position: 'relative' }}>
                    {p.coverPhotoUrl
                      ? <img src={p.coverPhotoUrl} alt="" style={{ width: '100%', height: 120, objectFit: 'cover', display: 'block' }}/>
                      : <MountainPhoto idx={p.coverPhotoIdx} height={120} flat/>
                    }
                    <div style={{ position: 'absolute', top: 10, left: 10, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      <StatusChip name={p.statusName ?? ''} color={p.statusColor ?? '#9CA3AF'}/>
                      {isSearching && p.archived && <ArchivedBadge onDark/>}
                    </div>
                  </div>
                  <div style={{ padding: '12px 14px 14px' }}>
                    <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--text)', marginBottom: 2 }}>{p.title}</div>
                    <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginBottom: 10 }}>{formatDates(p.startDate, p.endDate)} · {t('{count} people', { count: p.memberCount })}</div>
                    {p.tags.length > 0 && <div style={{ marginBottom: 10 }}><ProfileAttributeBadges attributes={p.tags} compact/></div>}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <AvatarStack names={p.memberNames} urls={p.memberAvatarUrls} size={22}/>
                      {p.taskCount > 0 && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 'var(--fs-sm)', color: 'var(--text-3)' }}>
                          <Icon name="check" size={12}/>{p.completedTaskCount}/{p.taskCount}
                        </span>
                      )}
                    </div>
                    <div style={{ marginTop: 8 }}><LatestMessagePreview message={p.latestMessage}/></div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Mobile FAB */}
      {isMobile && canCreateProject && <Fab onClick={() => setShowCreate(true)} label={t('New {label}', { label: projectLabel })}/>}
    </div>
  )
}
