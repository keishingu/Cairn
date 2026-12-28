'use client'

import React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Icon, Avatar, StatusChip } from '../primitives'
import { ChannelMemberSheet } from '../mobile/channel-member-sheet'
import { FileTypeIcon, GoogleDocsIcon } from '../file-type-icon'
import { InlineFileNameEditor } from '../inline-file-name-editor'
import { RowActionMenu } from '../row-action-menu'
import { TaskDeleteDialog } from '../task-delete-dialog'
import { TaskDetailPanel } from '../task-detail-panel'
import { ImageLightbox, type LightboxImage } from '../image-lightbox'
import { MarkdownContent } from '../markdown-content'
import { ProfileAttributeBadges } from '../profile-attribute-badges'
import { StatusDot } from '../status-dot'
import { CreateTaskModal, type CreateTaskChannel } from './create-task-modal'
import { useTasksByScope } from '@/hooks/use-project-tasks'
import { useChannelFiles } from '@/hooks/use-channel-files'
import { useRenameFile } from '@/hooks/use-rename-file'
import { useT } from '@/components/locale-provider'
import { fetchWithAuth } from '@/lib/fetch-with-auth'
import { formatTaskTitleForDisplay } from '@/lib/task-title-display'
import type { UserStatus } from '@/lib/user-status'
import { useWorkspacePermissions } from '@/hooks/use-current-user'
import type { ProjectDto } from '@/app/api/projects/route'
import type { TaskDto } from '@/app/api/tasks/route'
import type { ChannelFileDto } from '@/app/api/channels/[channelId]/files/route'

export interface ChatDetailMember {
  /** ワークスペースメンバーの userId（プロフィールを開けるときのみ。全体チャンネルでは未取得） */
  userId?: string
  name: string
  url: string | null
  /** 本人が設定したステータス。ワークスペースメンバー一覧で引けないときは未定義でドットを出さない */
  status?: UserStatus
}

export interface ChatDetailSidebarProps {
  isProject: boolean
  isDm: boolean
  isPrivate: boolean
  channelName: string
  currentDmAvatarUrl: string | null | undefined
  /** DM 相手の userId（プロフィールを開く用） */
  dmParticipantId: string | null
  /** プロジェクトチャンネルの紐づくプロジェクト概要（未取得なら null） */
  project: ProjectDto | null
  channelMembers: ChatDetailMember[]
  /** メンバー欄の見出し（チャンネル種別で意味が変わるため）。null のときは欄ごと非表示 */
  memberLabel: string | null
  channelId: string | null
  showMemberInvite: boolean
  onInviteMember: () => void
  onCloseMemberInvite: () => void
  /** 紐づくプロジェクトを詳細パネルで開く */
  onOpenProject: () => void
  /** メンバーのプロフィールを開く */
  onOpenMember: (userId: string) => void
  /** ファイルが共有されたメッセージへジャンプする */
  onJumpToMessage: (messageId: string) => void
  /** モバイルのドロワーでは、タスク詳細を全画面で開く */
  isMobile?: boolean
}

function formatDate(iso: string): string {
  // Postgres date 列の 'YYYY-MM-DD' を UTC 解釈せずローカル日付として扱う（負オフセットで前日になるのを防ぐ）
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${y}/${m}/${d}`
}

function formatDateRange(
  start: string | null,
  end: string | null,
  t: (message: string, values?: Record<string, string | number>) => string,
): string | null {
  if (!start && !end) return null
  if (start && end) return t('{start} – {end}', { start: formatDate(start), end: formatDate(end) })
  if (start) return t('{start} –', { start: formatDate(start) })
  return t('– {end}', { end: formatDate(end!) })
}

function formatFileSize(bytes: number | null): string {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

function formatFileTimestamp(iso: string): string {
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function isMarkdownFile(file: ChannelFileDto): boolean {
  return file.fileType !== 'link' && (
    file.mimeType === 'text/markdown' || file.fileName.toLowerCase().endsWith('.md')
  )
}

function isPlainTextFile(file: ChannelFileDto): boolean {
  return file.fileType !== 'link' && (
    file.mimeType === 'text/plain' || file.fileName.toLowerCase().endsWith('.txt')
  )
}

function isPreviewableTextFile(file: ChannelFileDto): boolean {
  return isMarkdownFile(file) || isPlainTextFile(file)
}

function isImageFile(file: ChannelFileDto): boolean {
  return file.fileType !== 'link' && (file.mimeType?.startsWith('image/') ?? false)
}

const TextFilePreviewDialog = ({ file, onClose }: { file: ChannelFileDto; onClose: () => void }) => {
  const t = useT()
  const { data: content, isLoading, isError } = useQuery<string>({
    queryKey: ['attachment-text-preview', file.id],
    queryFn: async () => {
      const res = await fetchWithAuth(`/api/attachments/${file.id}`)
      if (!res.ok) throw new Error('Failed to fetch text preview')
      return res.text()
    },
  })

  return (
    <div role="dialog" aria-modal="true" aria-label={t('Preview of {name}', { name: file.fileName })} onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 'var(--z-modal)', background: 'var(--overlay)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div onClick={e => e.stopPropagation()} style={{ width: 'min(920px, 100%)', maxHeight: 'min(760px, 90vh)', display: 'flex', flexDirection: 'column', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow-pop)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <FileTypeIcon mimeType={file.mimeType} fileName={file.fileName} fileId={file.id}/>
          <div style={{ flex: 1, minWidth: 0, fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.fileName}</div>
          <a href={`/api/attachments/${file.id}`} target="_blank" rel="noopener noreferrer" style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>{t('Open in a new tab')}</a>
          <button onClick={onClose} aria-label={t('Close preview')} style={{ border: 'none', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', display: 'flex', padding: 4 }}><Icon name="close" size={16}/></button>
        </div>
        <div style={{ padding: 24, overflowY: 'auto', color: 'var(--text)', fontSize: 'var(--fs-lg)', lineHeight: 1.7 }}>
          {isLoading ? <div style={{ color: 'var(--text-3)', fontSize: 'var(--fs-md)' }}>{t('Loading text...')}</div>
            : isError ? <div style={{ color: 'var(--red-text)', fontSize: 'var(--fs-md)' }}>{t('Could not load the text preview.')}</div>
              : isMarkdownFile(file) ? <MarkdownContent content={content ?? ''} fontSize={14} lineHeight={1.7}/>
                : <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', fontSize: 'var(--fs-lg)', lineHeight: 1.7 }}>{content ?? ''}</pre>}
        </div>
      </div>
    </div>
  )
}

// 長い説明文は5行でクランプし、下端をフェードアウト → 「続きを読む」で全文展開する
const ExpandableDescription = ({ text }: { text: string }) => {
  const t = useT()
  const ref = React.useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = React.useState(false)
  const [clamped, setClamped] = React.useState(false)

  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // クランプ時に内容が溢れているか（=「続きを読む」が必要か）を判定
    setClamped(el.scrollHeight > el.clientHeight + 1)
  }, [text])

  const collapsedStyle: React.CSSProperties = expanded ? {} : {
    display: '-webkit-box',
    WebkitLineClamp: 5,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  }

  return (
    <div>
      <div style={{ position: 'relative' }}>
        <p ref={ref} style={{ margin: 0, fontSize: 'var(--fs-md)', lineHeight: 1.6, color: 'var(--text-2)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', ...collapsedStyle }}>
          {text}
        </p>
        {clamped && !expanded && (
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 28, background: 'linear-gradient(to bottom, transparent, var(--card))', pointerEvents: 'none' }}/>
        )}
      </div>
      {clamped && (
        <button
          onClick={() => setExpanded(e => !e)}
          style={{ marginTop: 4, border: 'none', background: 'transparent', color: 'var(--accent-text)', fontSize: 'var(--fs-sm)', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}
        >
          {expanded ? t('Close') : t('Read more')}
        </button>
      )}
    </div>
  )
}

// チェックボックス付きのタスク箇条書き。チェックは PATCH で連動し、進捗にも反映される
const TaskChecklist = ({ project, channel, onJumpToMessage, isMobile = false }: {
  project: ProjectDto | null
  channel: CreateTaskChannel | null
  onJumpToMessage: (messageId: string) => void
  isMobile?: boolean
}) => {
  const t = useT()
  const scope = project ? { projectId: project.id } : { channelId: channel!.id }
  const { data: tasks = [], isLoading, isError, error, toggleMutation } = useTasksByScope(scope)
  const listRef = React.useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = React.useState(false)
  const [clamped, setClamped] = React.useState(false)
  const [detailTaskId, setDetailTaskId] = React.useState<string | null>(null)
  const [deletingTask, setDeletingTask] = React.useState<TaskDto | null>(null)
  const [showCreateDialog, setShowCreateDialog] = React.useState(false)
  const { canWrite } = useWorkspacePermissions()

  const toggle = (id: string, status: TaskDto['status']) =>
    toggleMutation.mutate({ id, newStatus: status === 'done' ? 'todo' : 'done' })

  // 未完了タスクを上に、完了済みタスクを下にまとめる（各グループ内の順序は維持）
  const sortedTasks = React.useMemo(
    () => [...tasks].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done')),
    [tasks],
  )

  // 読み込み済みなら実データ、未読込なら ProjectDto の集計値を使う
  const total = isLoading && project ? project.taskCount : tasks.length
  const completed = isLoading && project ? project.completedTaskCount : tasks.filter(t => t.status === 'done').length

  React.useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    setClamped(el.scrollHeight > el.clientHeight + 1)
  }, [sortedTasks])

  const collapsedStyle: React.CSSProperties = expanded ? {} : {
    maxHeight: 220,
    overflow: 'hidden',
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Icon name="check" size={12} color="var(--accent)"/>
          {t('Tasks')}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-3)', fontWeight: 600 }}>
            {completed} / {total}
          </span>
          {channel && canWrite && (
            <button
              type="button"
              onClick={() => setShowCreateDialog(true)}
              aria-label={t('Add a task')}
              style={{ width: 24, height: 24, borderRadius: 999, border: '1px solid var(--border)', background: 'var(--card-2)', color: 'var(--text-3)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
            >
              <Icon name="plus" size={12}/>
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', padding: '8px 0 2px' }}>{t('Loading...')}</div>
      ) : isError ? (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--red-text)', padding: '8px 0 2px' }}>{error.message}</div>
      ) : tasks.length === 0 ? (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', padding: '8px 0 2px' }}>{t('No tasks yet')}</div>
      ) : (
        <div>
          <div style={{ position: 'relative' }}>
            <div ref={listRef} style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 2, ...collapsedStyle }}>
              {sortedTasks.map(task => {
                const done = task.status === 'done'
                return (
                  <div key={task.id} className="chat-detail-row" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '4px 0' }}>
                    <button
                      onClick={() => toggle(task.id, task.status)}
                      aria-pressed={done}
                      aria-label={done ? t('Mark task as not done') : t('Mark task as done')}
                      style={{
                        flexShrink: 0, marginTop: 1, width: 16, height: 16, borderRadius: '50%',
                        border: done ? 'none' : '1.5px solid var(--border-2)',
                        background: done ? 'var(--accent)' : 'transparent',
                        color: '#fff', cursor: 'pointer', padding: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}
                    >
                      {done && <Icon name="check" size={10} color="#fff" strokeWidth={3}/>}
                    </button>
                    {task.sourceMessageId ? (
                      <button type="button" onClick={() => onJumpToMessage(task.sourceMessageId!)} title={t('Go to the message that created this task')}
                        style={{ padding: 0, border: 'none', background: 'transparent', font: 'inherit', fontSize: 'var(--fs-md)', lineHeight: 1.5, color: done ? 'var(--text-4)' : 'var(--text-2)', textDecoration: done ? 'line-through' : 'none', wordBreak: 'break-word', flex: 1, textAlign: 'left', cursor: 'pointer' }}>
                        {formatTaskTitleForDisplay(task.title)}
                        <span aria-label={t('Linked to a message')} style={{ display: 'inline-flex', marginLeft: 4, verticalAlign: 'text-bottom' }}>
                          <Icon name="chat" size={11} color="var(--text-4)"/>
                        </span>
                      </button>
                    ) : (
                      <span style={{ fontSize: 'var(--fs-md)', lineHeight: 1.5, color: done ? 'var(--text-4)' : 'var(--text-2)', textDecoration: done ? 'line-through' : 'none', wordBreak: 'break-word', flex: 1 }}>
                        {formatTaskTitleForDisplay(task.title)}
                      </span>
                    )}
                    <div className="chat-detail-row-action">
                      <RowActionMenu
                        triggerStyle={{ padding: '3px 4px' }}
                        actions={[
                          { icon: 'eye', label: t('Open details'), onSelect: () => setDetailTaskId(task.id) },
                          { icon: 'trash', label: t('Delete'), danger: true, onSelect: () => setDeletingTask(task) },
                        ]}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
            {clamped && !expanded && (
              <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 28, background: 'linear-gradient(to bottom, transparent, var(--card))', pointerEvents: 'none' }}/>
            )}
          </div>
          {clamped && (
            <button
              onClick={() => setExpanded(e => !e)}
              style={{ marginTop: 4, border: 'none', background: 'transparent', color: 'var(--accent-text)', fontSize: 'var(--fs-sm)', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}
            >
              {expanded ? t('Show less') : t('Show all')}
            </button>
          )}
        </div>
      )}
      {detailTaskId && <TaskDetailPanel taskId={detailTaskId} isMobile={isMobile} onClose={() => setDetailTaskId(null)} />}
      <TaskDeleteDialog task={deletingTask} onClose={() => setDeletingTask(null)} />
      {showCreateDialog && channel && <CreateTaskModal channel={channel} onClose={() => setShowCreateDialog(false)}/>}
    </div>
  )
}

// チャンネル内でアップロード・共有されたファイルの一覧。3件を超える分は「すべて表示」で展開する。
// クリックすると、ファイル自体ではなく共有元のメッセージへジャンプする。
const ChannelFilesSection = ({ channelId, onJumpToMessage }: {
  channelId: string | null
  onJumpToMessage: (messageId: string) => void
}) => {
  const t = useT()
  const { data: files = [], isLoading, isError } = useChannelFiles(channelId)
  const renameFile = useRenameFile()
  const [expanded, setExpanded] = React.useState(false)
  const [renamingFileId, setRenamingFileId] = React.useState<string | null>(null)
  const [textPreviewFile, setTextPreviewFile] = React.useState<ChannelFileDto | null>(null)
  const [lightboxIndex, setLightboxIndex] = React.useState<number | null>(null)

  const VISIBLE_COUNT = 3
  const visibleFiles = expanded ? files : files.slice(0, VISIBLE_COUNT)
  const hasMore = files.length > VISIBLE_COUNT
  const imageFiles = React.useMemo(() => files.filter(isImageFile), [files])
  const lightboxImages = React.useMemo<LightboxImage[]>(() => imageFiles.map(file => ({
    key: file.id,
    src: `/api/attachments/${file.id}`,
    caption: file.fileName,
  })), [imageFiles])

  const openFile = (file: ChannelFileDto) => {
    if (isPreviewableTextFile(file)) {
      setTextPreviewFile(file)
      return
    }
    if (isImageFile(file)) {
      const index = imageFiles.findIndex(image => image.id === file.id)
      if (index >= 0) setLightboxIndex(index)
      return
    }
    window.open(file.fileType === 'link' && file.externalUrl ? file.externalUrl : `/api/attachments/${file.id}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--divider)' }}>
      <div className="section-label" style={{ marginBottom: 8 }}>{t('Files')}</div>
      {isLoading ? (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', padding: '4px 0' }}>{t('Loading...')}</div>
      ) : isError ? (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--red-text)', padding: '4px 0' }}>{t('Could not load files')}</div>
      ) : files.length === 0 ? (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', padding: '4px 0' }}>{t('No files yet')}</div>
      ) : (
        <div>
          {visibleFiles.map((f: ChannelFileDto) => {
            const isLink = f.fileType === 'link'
            const sizeStr = formatFileSize(f.fileSize)
            const meta = isLink ? t('External link') : [sizeStr, formatFileTimestamp(f.createdAt)].filter(Boolean).join(' · ')
            const canJump = f.sourceMessageId !== null
            const isRenaming = renamingFileId === f.id
            const fileIcon = isLink && f.externalUrl
              ? <GoogleDocsIcon url={f.externalUrl} width={26} height={30}/>
              : <FileTypeIcon mimeType={f.mimeType} fileName={f.fileName} fileId={f.id} width={26} height={30}/>
            const fileMeta = <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-4)' }}>{meta}</div>

            return (
              <div
                key={f.id}
                className="chat-detail-row hover-bg"
                style={{ width: 'calc(100% + 12px)', display: 'flex', alignItems: 'center', gap: 2, padding: '5px 2px 5px 6px', margin: '0 -6px', borderRadius: 7 }}
              >
                {isRenaming ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                    {fileIcon}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <InlineFileNameEditor
                        fileName={f.fileName}
                        fontSize={12}
                        onSave={fileName => renameFile.mutateAsync({ fileId: f.id, fileName })}
                        onCancel={() => setRenamingFileId(null)}
                      />
                      {fileMeta}
                    </div>
                  </div>
                ) : (
                  <>
                  <button type="button" onClick={() => openFile(f)} title={t('Open file')}
                    style={{ flexShrink: 0, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex' }}>
                    {fileIcon}
                  </button>
                  <button
                    type="button"
                    onClick={() => f.sourceMessageId && onJumpToMessage(f.sourceMessageId)}
                    disabled={!canJump}
                    title={canJump ? t('Go to the message where this was shared') : t('The original message could not be found')}
                    style={{ flex: 1, minWidth: 0, padding: 0, border: 'none', background: 'transparent', textAlign: 'left', fontFamily: 'inherit', cursor: canJump ? 'pointer' : 'default' }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {f.fileName}
                      </div>
                      {fileMeta}
                    </div>
                  </button>
                  </>
                )}
                {!isRenaming && (
                  <div className="chat-detail-row-action"><RowActionMenu
                    triggerStyle={{ padding: '3px 4px' }}
                    actions={[
                      { icon: 'eye', label: t('Open file'), onSelect: () => openFile(f) },
                      ...(f.canMutate ? [{ icon: 'edit', label: t('Rename'), onSelect: () => setRenamingFileId(f.id) }] : []),
                    ]}
                  /></div>
                )}
              </div>
            )
          })}
          {hasMore && (
            <button
              onClick={() => setExpanded(e => !e)}
              style={{ marginTop: 4, border: 'none', background: 'transparent', color: 'var(--accent-text)', fontSize: 'var(--fs-sm)', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}
            >
              {expanded ? t('Show less') : t('Show all')}
            </button>
          )}
        </div>
      )}
      {textPreviewFile && <TextFilePreviewDialog file={textPreviewFile} onClose={() => setTextPreviewFile(null)} />}
      {lightboxIndex !== null && lightboxImages.length > 0 && (
        <ImageLightbox images={lightboxImages} index={Math.min(lightboxIndex, lightboxImages.length - 1)} onIndexChange={setLightboxIndex} onClose={() => setLightboxIndex(null)} />
      )}
    </div>
  )
}

// 紐づくプロジェクトの概要（ステータス・説明・タスク進捗）。期間・詳細パネルへの導線は見出し部分に表示
const ProjectOverview = ({ project, onJumpToMessage, isMobile }: { project: ProjectDto; onJumpToMessage: (messageId: string) => void; isMobile?: boolean }) => {
  return (
    <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--divider)', display: 'flex', flexDirection: 'column', gap: 12 }}>
      {project.statusName && (
        <div>
          <StatusChip name={project.statusName} color={project.statusColor ?? 'var(--text-3)'}/>
        </div>
      )}

      <ProfileAttributeBadges attributes={project.tags}/>

      {project.description && <ExpandableDescription text={project.description}/>}

      <TaskChecklist project={project} channel={null} onJumpToMessage={onJumpToMessage} isMobile={!!isMobile}/>
    </div>
  )
}

// PC サイドバー / モバイルドロワーで共有する中身
const ChatDetailContent = ({
  isProject, isDm, isPrivate, channelName,
  currentDmAvatarUrl, dmParticipantId, project, channelMembers, memberLabel,
  channelId, showMemberInvite, onInviteMember, onCloseMemberInvite,
  onOpenProject, onOpenMember, onJumpToMessage, isMobile,
}: ChatDetailSidebarProps) => {
  const t = useT()
  return (
  <>
    {isProject ? (
      <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--divider)' }}>
        <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600 }}>{channelName}</div>
        {project && formatDateRange(project.startDate, project.endDate, t) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 'var(--fs-sm)', color: 'var(--text-3)', marginTop: 4 }}>
            <Icon name="calendar" size={12} color="var(--text-4)"/>
            {formatDateRange(project.startDate, project.endDate, t)}
          </div>
        )}
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', marginTop: 4 }}>{t('Project channel')}</div>
        <button
          onClick={onOpenProject}
          className="btn btn-block"
          style={{ marginTop: 10 }}
        >
          <Icon name="arrowRight" size={13}/>
          {t('Open project')}
        </button>
      </div>
    ) : (
      <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--divider)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {isDm
            ? <Avatar name={channelName} url={currentDmAvatarUrl ?? null} size={18}/>
            : isPrivate
              ? <Icon name="lock" size={14} color="var(--amber-text)"/>
              : <Icon name="hash" size={14} color="var(--text-3)"/>}
          <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 600 }}>{channelName}</span>
        </div>
        {isDm && (
          <button
            onClick={() => dmParticipantId && onOpenMember(dmParticipantId)}
            disabled={!dmParticipantId}
            className="btn btn-block"
            style={{ marginTop: 10 }}
          >
            <Icon name="users" size={13}/>
            {t('View profile')}
          </button>
        )}
        {isPrivate && (
          <>
            <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--amber-soft)', border: '1px solid var(--amber)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="lock" size={12} color="var(--amber-text)"/>
              <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--amber-text)', fontWeight: 600 }}>{t('Only invited members can view this')}</span>
            </div>
            <button
              onClick={onInviteMember}
              className="btn btn-block"
              style={{ marginTop: 10 }}
            >
              <Icon name="userPlus" size={13}/>
              {t('Invite members')}
            </button>
            {showMemberInvite && channelId && (
              <ChannelMemberSheet channelId={channelId} onClose={onCloseMemberInvite}/>
            )}
          </>
        )}
      </div>
    )}

    {isProject && project && <ProjectOverview project={project} onJumpToMessage={onJumpToMessage} {...(isMobile ? { isMobile } : {})}/>}

    {!isProject && !isDm && channelId && (
      <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--divider)' }}>
        <TaskChecklist
          project={null}
          channel={{ id: channelId, name: channelName, isPrivate }}
          onJumpToMessage={onJumpToMessage}
          isMobile={!!isMobile}
        />
      </div>
    )}

    <ChannelFilesSection channelId={channelId} onJumpToMessage={onJumpToMessage}/>

    {memberLabel && (
    <div style={{ padding: '12px 16px' }}>
      <div className="section-label" style={{ marginBottom: 8 }}>{memberLabel}</div>
      {channelMembers.length === 0 ? (
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', padding: '4px 0' }}>{t('No members')}</div>
      ) : channelMembers.map(m => {
        const clickable = !!m.userId
        return (
          <div
            key={m.userId ?? m.name}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            onClick={clickable ? () => onOpenMember(m.userId!) : undefined}
            onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') onOpenMember(m.userId!) } : undefined}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '5px 6px',
              margin: '0 -6px', borderRadius: 7,
              cursor: clickable ? 'pointer' : 'default',
            }}
            className={clickable ? 'hover-bg' : undefined}
          >
            <div style={{ position: 'relative' }}>
              <Avatar name={m.name} url={m.url} size={24}/>
              {m.status && <StatusDot status={m.status} size={5}/>}
            </div>
            <span style={{ fontSize: 'var(--fs-md)', color: 'var(--text-2)', flex: 1 }}>{m.name}</span>
          </div>
        )
      })}
    </div>
    )}
  </>
  )
}

/** 右の詳細を縮めても、メッセージ欄に残す幅。PCシェルは窓幅ではモバイルに切り替わらない */
export const CHAT_DETAIL_MESSAGE_MIN_WIDTH = 320

function panelTitle({ isProject, isDm }: { isProject: boolean; isDm: boolean }): string {
  return isProject ? 'About this project' : isDm ? 'Direct messages' : 'About this channel'
}

// PC: 3カラムレイアウト右端の常設サイドバー。幅は左端の区切り線で変えられる
export const ChatDetailSidebar = ({
  width = 280,
  messageMinWidth,
  resize,
  ...props
}: ChatDetailSidebarProps & {
  width?: number
  /** 指定すると、親の幅からこの分を残して詳細パネルを縮める */
  messageMinWidth?: number
  resize?: { dragging: boolean; handleProps: React.HTMLAttributes<HTMLElement> }
}) => {
  const t = useT()
  return (
  <aside style={{ width, maxWidth: messageMinWidth == null ? undefined : `max(0px, calc(100% - ${messageMinWidth}px))`, minWidth: 0, flexShrink: messageMinWidth == null ? 0 : 1, position: 'relative', background: 'var(--card)', borderLeft: '1px solid var(--border)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
    {resize && (
      <div
        {...resize.handleProps}
        aria-label={t('Resize the detail panel')}
        title={t('Drag to resize, double-click to reset')}
        className="resize-handle"
        data-dragging={resize.dragging || undefined}
        style={{ position: 'absolute', top: 0, bottom: 0, left: -4, width: 7, cursor: 'col-resize', zIndex: 1, touchAction: 'none' }}
      />
    )}
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--divider)' }}>
        <h3 style={{ margin: 0, fontSize: 'var(--fs-md)', fontWeight: 600 }}>{t(panelTitle(props))}</h3>
      </div>
      <ChatDetailContent {...props}/>
    </div>
  </aside>
  )
}

// モバイル: ベルと同じく右からスライドインするインフォメーションドロワー
// （MobileNav が --z-nav で固定されているため、ナビより前面に出す）
export const ChatInfoDrawer = ({ onClose, ...props }: ChatDetailSidebarProps & { onClose: () => void }) => {
  const t = useT()
  return (
  <>
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-drawer-backdrop)', animation: 'notifFadeIn .15s ease-out' }}/>
    <aside style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(86vw, 360px)', background: 'var(--card)', borderLeft: '1px solid var(--border)', boxShadow: 'var(--shadow-lg)', zIndex: 'var(--z-drawer)', display: 'flex', flexDirection: 'column', overflow: 'auto', animation: 'notifSlideIn .2s cubic-bezier(.2,.7,.3,1)' }}>
      <div style={{ padding: '14px 16px 12px', paddingTop: 'max(14px, env(safe-area-inset-top))', borderBottom: '1px solid var(--divider)', display: 'flex', alignItems: 'center', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 'var(--fs-xl)', fontWeight: 600, flex: 1 }}>{t(panelTitle(props))}</h3>
        <button onClick={onClose} style={{ width: 30, height: 30, borderRadius: 8, border: 'none', background: 'var(--card-2)', color: 'var(--text-3)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon name="close" size={15}/>
        </button>
      </div>
      <ChatDetailContent {...props} isMobile/>
    </aside>
  </>
  )
}
