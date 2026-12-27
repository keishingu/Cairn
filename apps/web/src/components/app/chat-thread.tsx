// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import React from 'react'
import { displayAppName, chatProjectRoleLabel, filterMentionCandidates, insertLineTaskMarkers, isVideoAttachmentMime, matchMentionQuery, sortMentionCandidatesByProject, type AttachmentDto, type MessageType, type ProfileAttributeDto, type ProjectMemberRole } from '@cairn/shared'
import type { MessageDto, ReplyToDto, SenderAppDto } from '@/app/api/channels/[channelId]/messages/route'
import { MessageCard, type CardAction } from '@/components/app/blocks/message-card'
import { AppEntryButtons } from '@/components/app/blocks/app-entry-buttons'
import { postCardAction } from '@/lib/apps/card-actions'
import type { AiNudgeDto } from '@/app/api/ai/nudges/route'
import { useQueryClient } from '@tanstack/react-query'
import { useBlockChatUser } from '@/hooks/use-block-chat-user'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Avatar, Modal, ModalHeader } from './primitives'
import { ConfirmDialog } from './confirm-dialog'
import { InlineError } from './inline-error'
import { ReportMessageDialog, type ReportReason } from './report-message-dialog'
import type { MoveSourceMessage } from '@/lib/chat/move-to-thread'
import { ProfileAttributeBadges } from './profile-attribute-badges'
import { RowActionMenu } from './row-action-menu'
import { MessageTaskDialog, type MessageTaskSubmitItem } from './message-task-dialog'
import { useMessageGallery } from '@/hooks/use-message-gallery'
import {
  galleryImagesOf,
  MessageGalleryDialog,
  type MessageGalleryImage,
} from './message-gallery-dialog'
import type { MessageTaskCandidateDto, MessageTaskCandidatesResponse, MessageTaskCreateResponse } from '@/app/api/messages/[messageId]/task/route'
import { decodeLinkedTasksKey, encodeLinkedTasksKey } from '@/lib/tasks/linked-tasks-key'
import { ReactionPicker } from './reaction-picker'
import { recordReactionHistory } from '@/hooks/use-reaction-history'
import { Icon } from './primitives'
import { FileTypeIcon } from './file-type-icon'
import { CreateTextFileDialog } from './create-text-file-dialog'
import { MarkdownContent } from './markdown-content'
import { ImageLightbox, type LightboxImage } from './image-lightbox'
import {
  chatQueryKeys,
  formatChatMessageTime,
  useChannelInitialMessage,
  useChannelMessageHistory,
  useChannelMessages,
  useChannelMembers,
  useDeleteMessage,
  useEditMessage,
  useEnsureMessageLoaded,
  useLoadOlderChannelMessages,
  useMarkChannelRead,
  type ChannelReadPosition,
  useRefreshChannelMessage,
  useSendChannelMessage,
  useToggleBookmark,
  useToggleMessageReaction,
  useWorkspaceMembers,
  useProjectChannels,
  ChannelMessagesError,
} from '@/lib/chat/client'
import { useCurrentUser } from '@/hooks/use-current-user'
import { useProjectMembers } from '@/hooks/use-project-members'
import { useProfileAttributes } from '@/hooks/use-profile-attributes'
import { useProjectRoles } from '@/hooks/use-project-roles'
import { useLocale, useT } from '@/components/locale-provider'
import { isImeConfirmingEnter } from '@/lib/chat/ime'
import { encodeInsertedMentions, survivingMentionTokenIds } from '@/lib/chat/mention-insertions'
import { shouldSendChatOnEnter } from '@/lib/chat/send-key'
import { useChatSendKeyMode } from '@/hooks/use-chat-send-key-mode'
import {
  ALL_MENTION_ID,
  ALL_MENTION_LABEL,
  PROJECT_MEMBERS_MENTION_ID,
  PROJECT_MEMBERS_MENTION_LABEL,
  attributeMentionTokenId,
  roleMentionTokenId,
  stripMentionsToText,
} from '@/lib/chat/mentions'
import { fetchWithAuth } from '@/lib/fetch-with-auth'
import { convertHeicToJpeg, isHeicLike } from '@/lib/process-image'
import { useHeicAccept } from '@/hooks/use-heic-accept'
import { createClient as createSupabaseClient } from '@/lib/supabase/client'
import { chatDraftKey } from '@/lib/storage-keys'
import { useCommand } from '@/lib/command-registry'
import { toast } from '@/lib/toast'
import { AttachmentUploadError, uploadAttachment, type UploadedAttachment } from '@/lib/attachments/upload-client'
import { VideoAttachment } from '@/components/app/video-attachment'
import { extractGoogleDocsUrls } from '@/lib/google-docs-url'
import { aiNudgeQueryKey, useAiNudgeFeedback, useAiNudges } from '@/hooks/use-ai-nudges'
import { useRealtimeChannel } from '@/components/realtime/use-realtime-channel'

// MIME タイプに加えて拡張子も列挙する。OS が拡張子→MIME のマッピングを持たない
// 環境ではファイルピッカーが MIME 指定だけだと PDF 等を選択不可にしてしまうため。
const ACCEPT_FILE_TYPES = [
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  // 動画は Solo の支援者本人だけが送れる。選べない人を作らず、送信時にサーバーが理由つきで断る
  'video/mp4', 'video/quicktime', 'video/webm',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/csv',
  // OS/ブラウザが.csvにtext/csvを正しく対応付けられない環境では、
  // MIMEタイプのみのacceptだとネイティブファイル選択ダイアログで.csvが除外されてしまうため、
  // 拡張子も明示してnormalizeMimeType側の救済ロジックまで到達できるようにする
  '.jpg', '.jpeg', '.png', '.gif', '.webp',
  '.mp4', '.m4v', '.mov', '.webm',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.pptx',
  '.txt', '.md', '.markdown', '.csv',
].join(',')

const EMPTY_MESSAGES: MessageDto[] = []
// クエリ未取得時の既定値。`data: x = []` だとレンダーごとに新しい配列になり、依存する useMemo
// （mentionNames 等）が作り直されて React.memo(ChatMessage) が効かず全メッセージを再パースする
const EMPTY_LIST: never[] = []

function isImageMime(mimeType: string | null): boolean {
  return mimeType?.startsWith('image/') ?? false
}

export { findInsertedMention, survivingMentionTokenIds } from '@/lib/chat/mention-insertions'

// 引用バーやプレビューでは Markdown を描画せず、メンション記法を素朴な @表示名 に戻した一行テキストにする。
// 通知バーと同じ stripMentionsToText を使い、canonical な `<@userId>` も旧形式 `<@userId|名前>` も可読化する。
// 送信/編集直後の楽観・POST/PATCH レスポンスはメンションが canonical のままキャッシュに載るため、
// nameOf（ワークスペースメンバーの userId→表示名）を渡して GET 再取得前でも @不明なメンバー を避ける
function toPlainSnippet(content: string, nameOf?: (userId: string) => string | undefined): string {
  return stripMentionsToText(content, nameOf)
    .replace(/\s+/g, ' ')
    .trim()
}

function isEmojiOnly(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  const stripped = trimmed
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[‍️⃣]/gu, '')
    .trim()
  return stripped.length === 0
}

type TranslateFn = (message: string, values?: Record<string, string | number>) => string

export async function copyMessageContent(content: string, t: TranslateFn): Promise<boolean> {
  if (!content.length) return false
  try {
    await navigator.clipboard.writeText(content)
    toast.success(t('Copied the message'))
    return true
  } catch {
    toast.error(t('Could not copy the message'))
    return false
  }
}

export async function copyMessageLink(url: string, t: TranslateFn): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url)
    toast.success(t('Copied the link'))
    return true
  } catch {
    toast.error(t('Could not copy the link'))
    return false
  }
}

interface PendingAttachment {
  fileId: string
  fileName: string
  mimeType: string | null
  fileSize: number | null
  previewUrl: string
}

interface FinalizeRetryAttachment {
  id: string
  channelId: string
  file: File
  error: string
  retryFinalize: () => Promise<UploadedAttachment>
  isRetrying?: boolean
}

interface PersistedDraft {
  text: string
  attachments: Omit<PendingAttachment, 'previewUrl'>[]
}

// ─── Message ──────────────────────────────────────────────────────

/** タスク化の候補（本文の各行）を取得する。失敗したらトーストで知らせて null を返す。 */
export async function fetchMessageTaskCandidates(messageId: string, t: TranslateFn): Promise<MessageTaskCandidateDto[] | null> {
  try {
    const res = await fetchWithAuth(`/api/messages/${messageId}/task`)
    const body = await res.json().catch(() => null) as (Partial<MessageTaskCandidatesResponse> & { error?: unknown }) | null
    if (!res.ok || !Array.isArray(body?.candidates)) {
      toast.error(typeof body?.error === 'string' ? body.error : t('Could not make a task from this message'))
      return null
    }
    return body.candidates
  } catch {
    toast.error(t('Could not make a task from this message'))
    return null
  }
}

/** 選んだ行（line）を編集後のタスク名（title）でタスク化する。成否はトーストで知らせ、成功したら true を返す。 */
export async function makeTasksFromMessage(messageId: string, items: MessageTaskSubmitItem[], t: TranslateFn): Promise<boolean> {
  try {
    const res = await fetchWithAuth(`/api/messages/${messageId}/task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    })
    const body = await res.json().catch(() => null) as (Partial<MessageTaskCreateResponse> & { error?: unknown }) | null
    if (!res.ok || !Array.isArray(body?.tasks) || body.tasks.length === 0 || typeof body.createdCount !== 'number') {
      toast.error(typeof body?.error === 'string' ? body.error : t('Could not make a task from this message'))
      return false
    }
    const message = body.createdCount === 0
      ? t('This message is already a task')
      : body.createdCount === 1 ? t('Added to tasks') : t('Added {count} tasks', { count: body.createdCount })
    const only = body.tasks.length === 1 ? body.tasks[0] : undefined
    toast.success(message, {
      action: { label: t('Open'), href: only ? `/tasks?taskId=${encodeURIComponent(only.id)}` : '/tasks' },
    })
    return true
  } catch {
    toast.error(t('Could not make a task from this message'))
    return false
  }
}

const REACTION_TOOLTIP_MAX_NAMES = 10
const REACTION_TOOLTIP_MAX_WIDTH = 320
// 10人分が折り返して収まる高さ。これより上に余白がなければ下に出す
const REACTION_TOOLTIP_MIN_SPACE_ABOVE = 120
// PC でメッセージ欄がこの幅以上なら、リアクションした人の名前をホバーなしで出す
const REACTION_NAMES_MIN_THREAD_WIDTH = 640
// 「他 1 人」は名前を出すのと幅が変わらないため、3人までは全員、4人以上は2人と残り人数を出す
const REACTION_INLINE_ALL_NAMES_MAX = 3
const REACTION_INLINE_ABBREVIATED_NAMES = 2

export const ChatMessage = React.memo(function ChatMessage({ messageId, messageType, senderId, currentUserId, senderName, senderAvatarUrl, senderEmail, senderProfileAttributes = [], senderProjectRole, senderProjectRoleName, senderProjectRoleColor, senderProjectRoleLegacy, createdAt, isEdited, content, reactions, attachments, replyTo, bookmarked, linkedTasksKey = '', blocked, blocks, blocksRevision, cardMentionNames, senderApp, imported, onCardStale, onReact, onEdit, onDelete, onCheckboxToggle, onReply, onBookmark, onMakeTask, onAddToGallery, onJumpToMessage, onCopyLink, onImageClick, onBlock, onMoveToThread, onOpenSender, selection, mentionNames, compact, isMobile, showReactionNames = false, focused, readOnly = false }: {
  messageId: string
  messageType: MessageType
  senderId: string
  currentUserId: string | undefined
  senderName: string
  senderAvatarUrl?: string | null
  senderEmail?: string | null
  senderProfileAttributes?: ProfileAttributeDto[]
  senderProjectRole?: ProjectMemberRole | null
  senderProjectRoleName?: string | null
  senderProjectRoleColor?: string | null
  senderProjectRoleLegacy?: ProjectMemberRole | null
  createdAt: string
  isEdited: boolean
  content: string
  reactions: Array<{ emoji: string; count: number; mine: boolean; userNames: string[] }>
  attachments: AttachmentDto[]
  replyTo: ReplyToDto | null
  bookmarked: boolean
  // memo を効かせるため、linkedTasks は配列でなく id / status / lineIndex / title を連結したキー文字列で受ける
  linkedTasksKey?: string | undefined
  blocked?: boolean | undefined
  /** messageType が blocks のときのカード本体。サーバーがボタンの value を落としたもの */
  blocks?: unknown[] | null | undefined
  /** カードの版（サーバーが計算したもの）。押下時に送り返す */
  blocksRevision?: string | null | undefined
  /** カード内のメンションの表示名（非活性のメンバーも含む、サーバーで解決したもの） */
  cardMentionNames?: Record<string, string> | undefined
  /** アプリ（Bot）の発言なら、そのアプリ。人間の発言なら null */
  senderApp?: SenderAppDto | null | undefined
  imported?: boolean | undefined
  /** カードの操作が古い版として断られたとき（card_changed）。最新のカードを取り直す */
  onCardStale?: ((messageId: string) => Promise<void>) | undefined
  onReact: (messageId: string, emoji: string) => void
  onEdit: (messageId: string, content: string) => void
  onDelete: (messageId: string) => void
  onCheckboxToggle: (messageId: string, index: number, checked: boolean) => void
  onReply: (messageId: string) => void
  onBookmark: (messageId: string) => void
  onMakeTask: (messageId: string) => void
  /** 渡されたときだけ、画像の添付があればメニューに「ギャラリーに追加」を出す（プロジェクトのチャンネルで親が渡す） */
  onAddToGallery?: ((messageId: string) => void) | undefined
  onJumpToMessage: (messageId: string) => void
  onCopyLink: (messageId: string) => void
  onImageClick: (attachmentId: string) => void
  onBlock?: ((userId: string) => Promise<void>) | undefined
  /** 渡されたときだけメニューに「スレッドに切り出す」を出す（親ワークスペースチャンネルかつ member 以上のときに親が渡す） */
  onMoveToThread?: (messageId: string) => void
  /** 渡されたときだけアバターを押して送信者のメンバー詳細を開ける（ワークスペースの在籍者で、アプリ・システムの発言でないとき） */
  onOpenSender?: (userId: string) => void
  /** 切り出すメッセージの選択モード。渡されたときはチェックボックスを出し、行のクリックで選択を切り替える */
  selection?: { selected: boolean; onToggle: (messageId: string) => void }
  mentionNames?: Map<string, string>
  compact?: boolean
  isMobile?: boolean
  /** メッセージ欄に十分な幅があるとき、リアクションした人の名前をチップ内に出す */
  showReactionNames?: boolean
  focused?: boolean
  /** 閲覧のみ（viewer）。返信・リアクション・タスク化などの書き込み操作を出さない（API も拒否する） */
  readOnly?: boolean
}) {
  const t = useT()
  const router = useRouter()
  const linkedTasks = React.useMemo(() => decodeLinkedTasksKey(linkedTasksKey), [linkedTasksKey])
  // アプリの発言は現在のアプリ名で出す（Bot の profile 名はインストール時の名前のまま残り得る）
  const displaySenderName = senderApp ? displayAppName(senderApp, t) : senderName
  // カードのメンションは、サーバーが解決した名前（非活性のメンバーを含む）を優先し、無ければ現在のメンバー一覧で引く
  // カードの操作はアプリへ届ける。結果のカードはアプリの chat.update が Realtime で届いて置き換わる
  const { locale } = useLocale()
  const handleCardAction = React.useCallback((action: CardAction) => postCardAction(messageId, blocksRevision ?? '', action, locale, onCardStale && (() => onCardStale(messageId))), [messageId, blocksRevision, locale, onCardStale])
  const cardNames = React.useMemo(() => {
    if (!cardMentionNames) return mentionNames
    const merged = new Map(mentionNames)
    for (const [id, name] of Object.entries(cardMentionNames)) merged.set(id, name)
    return merged
  }, [cardMentionNames, mentionNames])
  const [showPicker, setShowPicker] = React.useState(false)
  const [hovered, setHovered] = React.useState(false)
  const [editMode, setEditMode] = React.useState(false)
  const [editDraft, setEditDraft] = React.useState('')
  const [editComposing, setEditComposing] = React.useState(false)
  const [deleteConfirm, setDeleteConfirm] = React.useState(false)
  // メッセージ一覧のスクロール領域で切れないよう、ツールチップは fixed でボタンの上に置く
  const [hoveredReaction, setHoveredReaction] = React.useState<{ index: number; position: React.CSSProperties } | null>(null)
  // 「リアクションした人」の一覧で選択中の絵文字。null は閉じている
  const [reactionPeopleEmoji, setReactionPeopleEmoji] = React.useState<string | null>(null)
  // 既定で開く絵文字。名前を持つものを優先する（名前のない絵文字から開くと、他の絵文字には名前があるのに「表示できません」から始まる）
  const defaultReaction = reactions.find(reaction => reaction.userNames.length > 0) ?? reactions[0]
  // 選択中の絵文字が Realtime 更新で消えたら、残っている既定の絵文字を表示する
  const selectedReaction = reactionPeopleEmoji === null
    ? undefined
    : reactions.find(reaction => reaction.emoji === reactionPeopleEmoji) ?? defaultReaction
  const selectedEmoji = selectedReaction?.emoji ?? null
  React.useEffect(() => {
    // 選択状態も表示中の絵文字へ揃える。消えた絵文字を覚えたままだと、同じ絵文字が付け直された時に操作なしで表示が戻る。
    // 全て消えたら閉じる（残すと次に誰かが付けた時に勝手に開く）
    if (reactionPeopleEmoji !== null && reactionPeopleEmoji !== selectedEmoji) setReactionPeopleEmoji(selectedEmoji)
  }, [reactionPeopleEmoji, selectedEmoji])
  const openReactionPeople = () => { if (defaultReaction) setReactionPeopleEmoji(defaultReaction.emoji) }
  const addBtnRef = React.useRef<HTMLButtonElement>(null)
  const editTextareaRef = React.useRef<HTMLTextAreaElement>(null)
  const avatarSize = compact ? 30 : 36
  const px = compact ? '8px 14px' : '6px 16px'
  const emojiOnly = isEmojiOnly(content)
  // 行末に「✓ タスク」ラベルを出せたタスク。ラベルを出せない（行に対応しない・Markdown 描画しない本文）分だけ下部のチップで示す。
  // カード（blocks）は本文を Markdown で描かず行末ラベルを出せないため、すべてチップで示す（代替テキストの行で置けた扱いにして消さない）
  const inlinePlaced = React.useMemo(
    () => (blocked || emojiOnly || !content || messageType === 'blocks' ? linkedTasks.map(() => false) : insertLineTaskMarkers(content, linkedTasks).placed),
    [blocked, emojiOnly, content, messageType, linkedTasks],
  )
  const chipTasks = React.useMemo(() => linkedTasks.filter((_, index) => !inlinePlaced[index]), [linkedTasks, inlinePlaced])
  const isOwn = currentUserId === senderId
  // 取り込んだ過去ログは、紐づけで本人の投稿になっても編集・削除させない（API も拒否する）
  const canModify = isOwn && !imported && !readOnly
  const canCopy = content.length > 0
  const visibleProjectRole = chatProjectRoleLabel({
    legacyRole: senderProjectRole,
    roleName: senderProjectRoleName,
    configuredLegacyRole: senderProjectRoleLegacy,
  })
  const projectRoleColor = senderProjectRoleName ? senderProjectRoleColor : null

  const startEdit = () => {
    setEditDraft(content)
    setEditMode(true)
  }

  // 編集モードに入ったら確実に textarea をフォーカスする（rAF は commit 前に走り不安定なため effect で）
  React.useEffect(() => {
    if (!editMode) return
    const el = editTextareaRef.current
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) }
  }, [editMode])

  // 編集欄の高さを本文に合わせる（長文の編集でも全体を見渡せるよう、上限は画面の6割）
  const fitEditTextarea = React.useCallback(() => {
    const el = editTextareaRef.current
    if (!el) return
    const max = Math.round(window.innerHeight * 0.6)
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`
    el.style.overflowY = el.scrollHeight + 2 > max ? 'auto' : 'hidden'
  }, [])
  React.useLayoutEffect(() => {
    if (editMode) fitEditTextarea()
  }, [editMode, editDraft, fitEditTextarea])
  // 幅や画面の高さが変わると折り返しと上限が変わるため、そのたびに測り直す（本文が隠れたままスクロールできなくなるのを防ぐ）
  React.useEffect(() => {
    if (!editMode) return
    const el = editTextareaRef.current
    if (!el) return
    window.addEventListener('resize', fitEditTextarea)
    let lastWidth = el.clientWidth
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      // 高さは自分で変えるので、幅が変わったときだけ測り直す
      if (el.clientWidth === lastWidth) return
      lastWidth = el.clientWidth
      fitEditTextarea()
    })
    observer?.observe(el)
    return () => {
      window.removeEventListener('resize', fitEditTextarea)
      observer?.disconnect()
    }
  }, [editMode, fitEditTextarea])

  // メッセージ選択中のキーボード操作（e=編集 / r=リアクション / d=削除）を受ける
  React.useEffect(() => {
    const onEditEvt = (e: Event) => { if ((e as CustomEvent<string>).detail === messageId && canModify) startEdit() }
    const onReactEvt = (e: Event) => { if ((e as CustomEvent<string>).detail === messageId && !readOnly) setShowPicker(true) }
    const onDeleteEvt = (e: Event) => { if ((e as CustomEvent<string>).detail === messageId && canModify) setDeleteConfirm(true) }
    window.addEventListener('cairn:edit-message', onEditEvt)
    window.addEventListener('cairn:react-message', onReactEvt)
    window.addEventListener('cairn:delete-message', onDeleteEvt)
    return () => {
      window.removeEventListener('cairn:edit-message', onEditEvt)
      window.removeEventListener('cairn:react-message', onReactEvt)
      window.removeEventListener('cairn:delete-message', onDeleteEvt)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageId, canModify, content, readOnly])

  const submitEdit = () => {
    const trimmed = editDraft.trim()
    if (trimmed && trimmed !== content) onEdit(messageId, trimmed)
    setEditMode(false)
  }

  const handleEditKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); setEditMode(false) }
    if (e.key === 'Enter' && !e.shiftKey) {
      // スマホは Enter を改行に使い、保存はボタンのみ（誤操作防止）
      if (isMobile) return
      if (isImeConfirmingEnter(e, editComposing)) return
      e.preventDefault()
      submitEdit()
    }
  }

  // ホバーツールバー（モバイルは名前行の右端に常時表示、PC はホバー時に本文へ重ねる）。
  // モバイルで本文列の横に置くと、右上の導線のために本文まで狭くなる。
  const handleCopy = React.useCallback(() => {
    void copyMessageContent(content, t)
  }, [content, t])
  const [reportOpen, setReportOpen] = React.useState(false)
  const [blockConfirm, setBlockConfirm] = React.useState(false)
  const submitReport = async (input: { reason: ReportReason; details?: string }) => {
    const res = await fetchWithAuth(`/api/messages/${messageId}/report`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
    if (!res.ok) {
      const data = await res.json().catch(() => null) as { error?: string } | null
      throw new Error(data?.error ?? t('Could not report the message'))
    }
    toast.success(t('Reported the message'))
  }
  const blockUser = async () => {
    if (!onBlock) throw new Error(t('Could not block the user'))
    await onBlock(senderId)
    toast.success(t('Blocked the user'))
  }

  // MarkdownContent の React.memo を効かせるため、チェックボックストグルを安定参照で渡す
  const handleCheckboxToggle = React.useCallback(
    (index: number, checked: boolean) => onCheckboxToggle(messageId, index, checked),
    [onCheckboxToggle, messageId],
  )

  // システムメッセージ（プロジェクトのステータス・日程・概要変更の通知）は中央寄せの控えめな1行で表示する
  if (messageType === 'system') {
    return (
      <div data-message-id={messageId} style={{ display: 'flex', justifyContent: 'center', padding: '6px 16px' }}>
        <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', background: 'var(--card-2)', border: '1px solid var(--divider)', borderRadius: 999, padding: '3px 12px', textAlign: 'center', lineHeight: 1.5 }}>
          {toPlainSnippet(content, id => mentionNames?.get(id))}
        </span>
      </div>
    )
  }

  const hasGalleryImage = galleryImagesOf(attachments).length > 0
  const menuActions = [
    { icon: 'link' as const, label: t('Copy link'), onSelect: () => onCopyLink(messageId) },
    ...(canCopy ? [{ icon: 'copy' as const, label: t('Copy'), onSelect: handleCopy }] : []),
    ...(!readOnly ? [{ icon: 'check' as const, label: t('Make a task'), onSelect: () => onMakeTask(messageId) }] : []),
    ...(!readOnly && onAddToGallery && hasGalleryImage ? [{ icon: 'image' as const, label: t('Add to the gallery'), onSelect: () => onAddToGallery(messageId) }] : []),
    ...(!readOnly && onMoveToThread ? [{ icon: 'arrowRight' as const, label: t('Move to thread'), onSelect: () => onMoveToThread(messageId) }] : []),
    ...(defaultReaction && defaultReaction.userNames.length > 0 ? [{ icon: 'users' as const, label: t('Show who reacted'), onSelect: openReactionPeople }] : []),
    ...(!isOwn ? [{ icon: 'flag' as const, label: t('Report'), onSelect: () => setReportOpen(true) }] : []),
    // アプリはユーザーではないのでブロックの対象にしない（止めるのはアンインストールか Bot をチャンネルから外す）
    // 取り込んだ過去ログの送信者は、紐づけた本人か取り込み用のプロフィールなので、ブロックの対象にしない
    ...(!isOwn && !senderApp && !imported ? [{ icon: 'user' as const, label: t('Block'), danger: true, onSelect: () => setBlockConfirm(true) }] : []),
    // 取り込んだ過去ログは本人でも編集・削除できない（API も拒否する）
    ...(canModify ? [
      { icon: 'edit' as const, label: t('Edit'), onSelect: startEdit },
      { icon: 'trash' as const, label: t('Delete'), danger: true, onSelect: () => setDeleteConfirm(true) },
    ] : []),
  ]
  const iconBtnStyle: React.CSSProperties = { border: 'none', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', padding: 3, borderRadius: 6, display: 'inline-flex', alignItems: 'center' }
  const messageActions = !editMode && !selection && (isMobile || hovered) && (
    <div style={isMobile
      ? { flexShrink: 0, display: 'flex', alignItems: 'center', gap: 2 }
      : { position: 'absolute', top: 4, right: 8, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, padding: '1px 3px', boxShadow: 'var(--shadow-sm)', display: 'flex', alignItems: 'center', gap: 1 }
    }>
      {!readOnly && (
        <button onClick={() => onReply(messageId)} title={t('Reply')} style={iconBtnStyle}>
          <Icon name="reply" size={14}/>
        </button>
      )}
      <button onClick={() => onBookmark(messageId)} title={bookmarked ? t('Remove bookmark') : t('Bookmarks')} style={{ ...iconBtnStyle, color: bookmarked ? 'var(--accent)' : 'var(--text-3)' }}>
        <Icon name="bookmark" size={14}/>
      </button>
      <RowActionMenu actions={menuActions}/>
    </div>
  )

  return (
    <div
      data-message-id={messageId}
      style={{
        display: 'flex', gap: compact ? 8 : 12, padding: px, alignItems: 'flex-start', position: 'relative',
        background: focused ? 'var(--accent-soft)' : hovered ? 'var(--card-2)' : 'transparent',
        borderLeft: focused ? '3px solid var(--accent)' : '3px solid transparent',
        transition: 'background .1s, border-color .1s',
      }}
      onMouseEnter={() => !isMobile && setHovered(true)}
      onMouseLeave={() => !isMobile && setHovered(false)}
      {...(selection ? { onClick: () => selection.onToggle(messageId) } : {})}
    >
      {selection && (
        <input
          type="checkbox"
          checked={selection.selected}
          onChange={() => selection.onToggle(messageId)}
          onClick={e => e.stopPropagation()}
          aria-label={t('Select message')}
          style={{ accentColor: 'var(--accent)', margin: '10px 0 0', flexShrink: 0, width: 16, height: 16 }}
        />
      )}
      {onOpenSender ? (
        <button
          type="button"
          onClick={() => onOpenSender(senderId)}
          title={senderEmail ?? undefined}
          aria-label={t('Open profile of {name}', { name: displaySenderName })}
          style={{ padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: '50%', flexShrink: 0 }}
        >
          <Avatar name={displaySenderName} url={senderAvatarUrl ?? null} size={avatarSize}/>
        </button>
      ) : (
        <div title={senderEmail ?? undefined}>
          <Avatar name={displaySenderName} url={senderApp ? senderApp.iconUrl : senderAvatarUrl ?? null} size={avatarSize}/>
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 3 }}>
          <div title={senderEmail ?? undefined} style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, flexWrap: 'wrap' }}>
            <span style={{ fontSize: compact ? 'var(--fs-md)' : 'var(--fs-lg)', fontWeight: 600, color: 'var(--text)' }}>{displaySenderName}</span>
            {/* 人間と取り違えないよう、アプリの発言には必ず印を付ける */}
            {senderApp && (
              <span style={{ padding: '1px 6px', borderRadius: 4, background: 'var(--card-2)', border: '1px solid var(--border)', color: 'var(--text-3)', fontSize: 'var(--fs-2xs)', fontWeight: 600 }}>
                {senderApp.uninstalled ? `${t('App')} · ${t('Uninstalled')}` : t('App')}
              </span>
            )}
            {/* 外部チャットから取り込んだ過去ログは、Cairn で投稿されたものと区別できるよう印を付ける */}
            {imported && (
              <span title={t('Imported from Teams. Past messages cannot be edited or deleted.')} style={{ padding: '1px 6px', borderRadius: 4, background: 'var(--card-2)', border: '1px solid var(--border)', color: 'var(--text-3)', fontSize: 'var(--fs-2xs)', fontWeight: 600 }}>
                {t('Imported from Teams')}
              </span>
            )}
            {visibleProjectRole && (
              <span style={{ padding: '1px 6px', borderRadius: 4, background: projectRoleColor ? 'var(--card-2)' : 'var(--violet-soft)', color: projectRoleColor ?? 'var(--violet-text)', fontSize: 'var(--fs-2xs)', fontWeight: 600 }}>
                {visibleProjectRole}
              </span>
            )}
            {!isMobile && <ProfileAttributeBadges attributes={senderProfileAttributes} compact />}
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-4)' }}>{formatChatMessageTime(createdAt)}</span>
            {isEdited && <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-4)', fontStyle: 'italic' }}>{t('Edited')}</span>}
          </div>
          {isMobile && messageActions}
        </div>
        {isMobile && senderProfileAttributes.length > 0 && (
          <span style={{ display: 'block', marginBottom: 4 }}>
            <ProfileAttributeBadges attributes={senderProfileAttributes} compact />
          </span>
        )}
        {replyTo && (
          <button
            onClick={() => !replyTo.isDeleted && onJumpToMessage(replyTo.id)}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, padding: '2px 8px',
              borderLeft: '2px solid var(--accent)', background: 'transparent',
              cursor: replyTo.isDeleted ? 'default' : 'pointer', width: '100%', maxWidth: '100%',
              minWidth: 0, overflow: 'hidden', fontFamily: 'inherit', textAlign: 'left',
            }}
          >
            <Icon name="reply" size={11} color="var(--text-4)"/>
            <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-3)', flexShrink: 0 }}>{replyTo.senderName}</span>
            <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {replyTo.isDeleted ? t('Deleted message') : toPlainSnippet(replyTo.content, id => mentionNames?.get(id)) || t('(Attachment)')}
            </span>
          </button>
        )}
        {blocked ? (
          <details><summary style={{ cursor: 'pointer', color: 'var(--text-3)', fontSize: 'var(--fs-md)' }}>{t('Message from a blocked user')}</summary><div style={{ marginTop: 6, fontSize: 'var(--fs-md)', color: 'var(--text-3)' }}>{content}</div></details>
        ) : editMode ? (
          <div style={{ marginBottom: 4 }}>
            <textarea
              ref={editTextareaRef}
              value={editDraft}
              onChange={e => setEditDraft(e.target.value)}
              onCompositionStart={() => setEditComposing(true)}
              onCompositionEnd={() => setEditComposing(false)}
              onKeyDown={handleEditKeyDown}
              rows={2}
              style={{
                width: '100%', border: '1px solid var(--accent)', borderRadius: 8,
                background: 'var(--card)', padding: '6px 10px',
                fontSize: compact ? 'var(--fs-md)' : 'var(--fs-lg)', color: 'var(--text)', outline: 'none',
                fontFamily: 'inherit', lineHeight: 1.5, resize: 'none', boxSizing: 'border-box',
              }}
            />
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={submitEdit}>{t('Save')}</button>
              <button type="button" className="btn btn-sm" onClick={() => setEditMode(false)}>{t('Cancel')}</button>
              {!isMobile && <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-4)', alignSelf: 'center' }}>{t('Enter to save · Esc to cancel')}</span>}
            </div>
          </div>
        ) : messageType === 'blocks' ? (
          <div style={{ fontSize: compact ? 'var(--fs-md)' : 'var(--fs-lg)', color: 'var(--text-2)', lineHeight: 1.6 }}>
            <MessageCard blocks={blocks} fallbackText={content} mentionNames={cardNames} onAction={handleCardAction} revision={blocksRevision} />
          </div>
        ) : (
          content && (
            <div style={{ fontSize: emojiOnly ? 40 : compact ? 'var(--fs-md)' : 'var(--fs-lg)', color: 'var(--text-2)', lineHeight: emojiOnly ? 1.2 : 1.6 }}>
              {emojiOnly ? content : (
                <MarkdownContent
                  content={content}
                  fontSize={compact ? 13 : 13.5}
                  lineHeight={1.6}
                  mentionNames={mentionNames}
                  lineTasks={linkedTasks}
                  {...(readOnly ? {} : { onCheckboxToggle: handleCheckboxToggle })}
                />
              )}
            </div>
          )
        )}
        {!blocked && attachments.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: content ? 8 : 4 }}>
            {attachments.map(a => isImageMime(a.mimeType) ? (
              <img
                key={a.fileId}
                src={`/api/attachments/${a.fileId}?thumb=1`}
                alt={a.fileName}
                onClick={() => onImageClick(a.id)}
                style={{
                  maxWidth: attachments.length === 1 ? 280 : 160,
                  maxHeight: 280,
                  width: 'auto',
                  height: 'auto',
                  borderRadius: 8,
                  objectFit: 'cover',
                  display: 'block',
                  cursor: 'pointer',
                }}
              />
            ) : isVideoAttachmentMime(a.mimeType) ? (
              <VideoAttachment key={a.fileId} fileId={a.fileId} fileName={a.fileName} maxWidth={attachments.length === 1 ? 360 : 240} />
            ) : (
              <a
                key={a.fileId}
                href={`/api/attachments/${a.fileId}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8,
                  padding: '8px 12px', borderRadius: 8,
                  background: 'var(--card-2)', border: '1px solid var(--border)',
                  color: 'var(--text-2)', textDecoration: 'none',
                  fontSize: 'var(--fs-md)', maxWidth: 240,
                }}
              >
                <FileTypeIcon mimeType={a.mimeType} fileName={a.fileName} width={28} height={32}/>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {a.fileName}
                </span>
              </a>
            ))}
          </div>
        )}
        {chipTasks.length > 0 && (() => {
          const doneCount = chipTasks.filter(task => task.status === 'done').length
          const allDone = doneCount === chipTasks.length
          const single = chipTasks.length === 1 ? chipTasks[0] : undefined
          const chipStyle: React.CSSProperties = {
            display: 'inline-flex', alignItems: 'center', gap: 4,
            height: compact ? 22 : 24, padding: '0 8px', borderRadius: 12,
            fontSize: 'var(--fs-sm)', fontWeight: 600, textDecoration: 'none',
            background: allDone ? 'var(--card-2)' : 'var(--accent-soft)',
            border: `1px solid ${allDone ? 'var(--border)' : 'var(--accent-border)'}`,
            color: allDone ? 'var(--text-3)' : 'var(--accent-text)',
            opacity: allDone ? 0.75 : 1,
          }
          const statusLabel = (status: 'todo' | 'in_progress' | 'done') =>
            status === 'done' ? t('Done') : status === 'in_progress' ? t('In progress') : t('Not started')
          return single ? (
            <Link
              href={`/tasks?taskId=${encodeURIComponent(single.id)}`}
              data-testid="linked-task-chip"
              data-task-status={single.status}
              title={t('Open task')}
              style={{ marginTop: 6, ...chipStyle }}
            >
              <Icon name="check" size={11}/> {t('Task')}
            </Link>
          ) : (
            <div style={{ marginTop: 6, display: 'inline-flex' }}>
              <RowActionMenu
                trigger={{
                  label: t('Show tasks'),
                  testId: 'linked-task-chip',
                  content: <><Icon name="check" size={11}/> {t('Task {done}/{total}', { done: doneCount, total: chipTasks.length })}</>,
                }}
                triggerStyle={{ ...chipStyle, cursor: 'pointer', fontFamily: 'inherit' }}
                actions={chipTasks.map(task => ({
                  icon: task.status === 'done' ? 'check' : 'external-link',
                  label: task.title,
                  verbatim: true,
                  hint: statusLabel(task.status),
                  onSelect: () => router.push(`/tasks?taskId=${encodeURIComponent(task.id)}`),
                }))}
              />
            </div>
          )
        })()}
        {(!readOnly || reactions.length > 0) && <div style={{ marginTop: 6, display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
          {reactions.map((r, i) => {
            const inlineNames = showReactionNames && !isMobile ? r.userNames.slice(0, r.count <= REACTION_INLINE_ALL_NAMES_MAX ? REACTION_INLINE_ALL_NAMES_MAX : REACTION_INLINE_ABBREVIATED_NAMES) : []
            const hiddenCount = r.count - inlineNames.length
            return (
            <span key={i} style={{ position: 'relative', display: 'inline-flex', minWidth: 0, maxWidth: '100%' }}
              onMouseEnter={e => {
                if (isMobile) return
                // 全員の名前が省略なしで見えていれば、同じ内容のツールチップで本文を隠さない
                const namesEl = e.currentTarget.querySelector('[data-reaction-names]')
                if (namesEl && hiddenCount <= 0 && namesEl.scrollWidth <= namesEl.clientWidth) return
                const rect = e.currentTarget.getBoundingClientRect()
                // 右端に近ければボタンの右端に揃えて左へ広げ、上に余白がなければ下に出す（幅が潰れて縦長になったり画面外へ出たりしないように）
                const horizontal = rect.left + REACTION_TOOLTIP_MAX_WIDTH + 8 <= window.innerWidth
                  ? { left: rect.left }
                  : { right: Math.max(8, window.innerWidth - rect.right) }
                const vertical = rect.top >= REACTION_TOOLTIP_MIN_SPACE_ABOVE
                  ? { bottom: window.innerHeight - rect.top + 6 }
                  : { top: rect.bottom + 6 }
                setHoveredReaction({ index: i, position: { ...horizontal, ...vertical } })
              }}
              onMouseLeave={() => !isMobile && setHoveredReaction(null)}
            >
              <button onClick={() => { if (!readOnly) onReact(messageId, r.emoji) }} disabled={readOnly} style={{
                height: compact ? 22 : 24, padding: '0 7px', borderRadius: 12,
                background: r.mine ? 'var(--accent-soft)' : 'var(--card-2)',
                border: `1px solid ${r.mine ? 'var(--accent)' : 'var(--border)'}`,
                fontSize: 'var(--fs-xs)', fontWeight: 600,
                color: r.mine ? 'var(--accent-text)' : 'var(--text-2)',
                display: 'inline-flex', alignItems: 'center', gap: 3,
                cursor: readOnly ? 'default' : 'pointer', fontFamily: 'inherit',
                minWidth: 0, whiteSpace: 'nowrap',
              }}>
                {r.emoji} {r.count}
                {inlineNames.length > 0 && (
                  <span style={{ display: 'inline-flex', minWidth: 0, marginLeft: 2, fontWeight: 500 }}>
                    {/* 長い名前は省略しても、残り人数は必ず見せる */}
                    <span data-reaction-names style={{ minWidth: 0, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis' }}>{inlineNames.join(t(', '))}</span>
                    {hiddenCount > 0 && <span style={{ flexShrink: 0, whiteSpace: 'pre' }}>{t(', ')}{t('{count} more people', { count: hiddenCount })}</span>}
                  </span>
                )}
              </button>
              {/* PCはホバーで抜粋、全員はPC・モバイルWebともメッセージの「…」メニューから表示 */}
              {!isMobile && hoveredReaction?.index === i && r.userNames.length > 0 && (
                <span style={{
                  position: 'fixed', ...hoveredReaction.position,
                  background: 'var(--text)', color: 'var(--bg)', borderRadius: 6, padding: '5px 9px',
                  fontSize: 'var(--fs-xs)', fontWeight: 500, lineHeight: 1.4, width: 'max-content', maxWidth: `min(${REACTION_TOOLTIP_MAX_WIDTH}px, calc(100vw - 16px))`, overflowWrap: 'anywhere', zIndex: 'var(--z-popover)',
                  boxShadow: 'var(--shadow-lg)', pointerEvents: 'none',
                }}>
                  {/* 多人数でも数行に収め、全員は「…」メニューの一覧で確認する */}
                  {r.userNames.slice(0, REACTION_TOOLTIP_MAX_NAMES).join(t(', '))}
                  {r.userNames.length > REACTION_TOOLTIP_MAX_NAMES && ` ${t('{count} more people', { count: r.userNames.length - REACTION_TOOLTIP_MAX_NAMES })}`}
                </span>
              )}
            </span>
            )
          })}
          {!readOnly && (
            <button ref={addBtnRef} onClick={() => setShowPicker(p => !p)} style={{
              width: compact ? 22 : 24, height: compact ? 22 : 24, borderRadius: 12,
              background: 'var(--card-2)', border: '1px solid var(--border)',
              fontSize: 'var(--fs-sm)', color: 'var(--text-3)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', fontFamily: 'inherit',
            }}>+</button>
          )}
          {showPicker && !readOnly && (
            <ReactionPicker anchorRef={addBtnRef} onSelect={emoji => onReact(messageId, emoji)} onClose={() => setShowPicker(false)} {...(isMobile ? { isMobile: true } : {})}/>
          )}
        </div>}
      </div>
      {!isMobile && messageActions}
      {selectedReaction && (
        <Modal onClose={() => setReactionPeopleEmoji(null)} label={t('Show who reacted')}>
          {/* モバイルWebは下からのシート、PCは中央のカード */}
          <div style={{
            ...(isMobile
              ? { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 20, borderTopRightRadius: 20, boxShadow: 'var(--shadow-sheet)', animation: 'slideUpSheet .22s cubic-bezier(.2,.7,.3,1)' }
              : { position: 'relative', width: 400, maxWidth: '100%', borderRadius: 12, border: '1px solid var(--border)', boxShadow: 'var(--shadow-lg)' }),
            maxHeight: '70dvh', background: 'var(--card)',
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
          }}>
            <ModalHeader title={t('Reactions ({count})', { count: reactions.reduce((total, reaction) => total + reaction.count, 0) })} onClose={() => setReactionPeopleEmoji(null)} />
            <div style={{ display: 'flex', gap: 6, padding: '12px 20px', overflowX: 'auto', flexShrink: 0 }}>
              {reactions.map(reaction => {
                const selected = reaction.emoji === selectedReaction.emoji
                return (
                  <button
                    key={reaction.emoji}
                    type="button"
                    aria-pressed={selected}
                    aria-label={t('{emoji} {count} reactions', { emoji: reaction.emoji, count: reaction.count })}
                    onClick={() => setReactionPeopleEmoji(reaction.emoji)}
                    style={{
                      height: 32, padding: '0 12px', borderRadius: 16, flexShrink: 0,
                      background: selected ? 'var(--accent-soft)' : 'var(--card-2)',
                      border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
                      color: selected ? 'var(--accent-text)' : 'var(--text-2)',
                      fontSize: 'var(--fs-md)', fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', touchAction: 'manipulation',
                    }}
                  >{reaction.emoji} {reaction.count}</button>
                )
              })}
            </div>
            <div style={{ overflowY: 'auto', overscrollBehavior: 'contain', padding: '0 20px calc(16px + env(safe-area-inset-bottom))' }}>
              {selectedReaction.userNames.length > 0 ? selectedReaction.userNames.map((name, index) => (
                <div key={`${name}-${index}`} style={{ padding: '10px 0', borderTop: '1px solid var(--divider)', color: 'var(--text-2)', fontSize: 'var(--fs-md)', overflowWrap: 'anywhere' }}>
                  {name}
                </div>
              )) : (
                <div style={{ padding: '10px 0', borderTop: '1px solid var(--divider)', color: 'var(--text-3)', fontSize: 'var(--fs-md)' }}>
                  {t('Could not show who reacted')}
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        open={deleteConfirm}
        title={t('Delete message')}
        message={t('Delete this message? This cannot be undone.')}
        onConfirm={() => onDelete(messageId)}
        onClose={() => setDeleteConfirm(false)}
      />
      <ConfirmDialog
        open={blockConfirm}
        title={t('Block {name}', { name: senderName })}
        message={t('You and this user will no longer be able to send each other direct messages.')}
        confirmLabel={t('Block')}
        busyLabel={t('Blocking...')}
        onConfirm={blockUser}
        onClose={() => setBlockConfirm(false)}
      />
      <ReportMessageDialog open={reportOpen} onSubmit={submitReport} onClose={() => setReportOpen(false)} />
    </div>
  )
})

// ─── Input ────────────────────────────────────────────────────────

const ChatInputBar = ({ placeholder, draft, setDraft, send, isPending, sendError, setSendError, isComposing, setIsComposing, compact, isMobile, pendingAttachments, finalizeRetries, onRetryFinalize, onRemoveFinalizeRetry, onFilesSelect, onRemoveAttachment, isUploading, uploadProgress, mentionMembers, mentionMembersError, onRetryMentionMembers, isRetryingMentionMembers, mentionAttributes, mentionRoles, includeAllMention, includeProjectMembersMention, mentionNames, onMentionInserted, onCreateTextFile, appEntryButtons, replyTarget, onCancelReply }: {
  placeholder: React.ReactNode
  draft: string
  setDraft: (v: string) => void
  send: () => void
  isPending: boolean
  sendError: string | null
  setSendError: (v: string | null) => void
  isComposing: boolean
  setIsComposing: (v: boolean) => void
  compact?: boolean
  isMobile?: boolean
  pendingAttachments: PendingAttachment[]
  finalizeRetries: FinalizeRetryAttachment[]
  onRetryFinalize: (id: string) => void
  onRemoveFinalizeRetry: (id: string) => void
  onFilesSelect: (files: File[]) => void
  onRemoveAttachment: (fileId: string) => void
  isUploading: boolean
  /** 再開可能アップロード（動画）の進捗（0〜100）。進捗の無い送信では null */
  uploadProgress: number | null
  mentionMembers?: { userId: string; displayName: string }[]
  /** 候補の絞り込みに必要なデータを取得できなかった時のメッセージ。候補の代わりに表示する */
  mentionMembersError?: string | null
  onRetryMentionMembers?: () => void
  isRetryingMentionMembers?: boolean
  mentionAttributes?: { id: string; name: string }[]
  // プロジェクトの役割（`@レビュワー`）。プロジェクトに紐づくチャンネルでだけ渡す
  mentionRoles?: { id: string; name: string }[]
  /** DM ではグループメンションを展開しないため候補から外す */
  includeAllMention?: boolean
  /** プロジェクトチャンネルのときだけ @project_members を候補に出す */
  includeProjectMembersMention?: boolean
  mentionNames?: Map<string, string>
  onMentionInserted?: (tokenId: string, displayName: string) => void
  onCreateTextFile: () => void
  /** アプリの起動口（投票など）。DM では渡さない */
  appEntryButtons?: React.ReactNode
  replyTarget: ReplyToDto | null
  onCancelReply: () => void
}) => {
  const t = useT()
  const { mode: activeSendKeyMode, error: sendKeyError, dismissError: dismissSendKeyError, toggle: toggleSendKeyMode } = useChatSendKeyMode()
  const [isDragOver, setIsDragOver] = React.useState(false)
  const dragCounterRef = React.useRef(0)

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData.items)
    const files = items
      .filter(item => item.kind === 'file')
      .map(item => item.getAsFile())
      .filter((f): f is File => f !== null)
    if (files.length > 0) {
      e.preventDefault()
      onFilesSelect(files)
    }
  }

  const hasFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')

  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasFileDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current += 1
    setIsDragOver(true)
  }
  const handleDragOver = (e: React.DragEvent) => {
    if (!hasFileDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
  }
  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasFileDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) setIsDragOver(false)
  }
  const handleDrop = (e: React.DragEvent) => {
    if (!hasFileDrag(e)) return
    e.stopPropagation()
    e.preventDefault()
    dragCounterRef.current = 0
    setIsDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) onFilesSelect(files)
  }

  const dropHandlers = {
    onDragEnter: handleDragEnter,
    onDragOver: handleDragOver,
    onDragLeave: handleDragLeave,
    onDrop: handleDrop,
  }

  const fileAccept = useHeicAccept(ACCEPT_FILE_TYPES)
  const [mentionQuery, setMentionQuery] = React.useState<string | null>(null)
  const [mentionAnchorPos, setMentionAnchorPos] = React.useState<number | null>(null)
  const [selectedIdx, setSelectedIdx] = React.useState(0)
  const [insertedMentions, setInsertedMentions] = React.useState<{ tokenId: string; displayName: string }[]>([])
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const imageInputRef = React.useRef<HTMLInputElement>(null)
  const docInputRef = React.useRef<HTMLInputElement>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)
  const compactInputRef = React.useRef<HTMLTextAreaElement>(null)
  const overlayRef = React.useRef<HTMLDivElement>(null)

  // ⌥I: メッセージ入力欄にフォーカス
  useCommand('chats.focusComposer', () => (textareaRef.current ?? compactInputRef.current)?.focus())

  // テキストエリアの高さを内容に合わせて自動調整する（改行・長文で行が増えても見切れないように）
  React.useEffect(() => {
    const el = textareaRef.current ?? compactInputRef.current
    if (!el) return
    const max = compact ? 240 : 320
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, max)}px`
  }, [draft, compact])

  // draft がクリアされたらメンション状態もリセット
  React.useEffect(() => {
    if (!draft) {
      setMentionQuery(null)
      setMentionAnchorPos(null)
      setInsertedMentions([])
    }
  }, [draft])

  // 本文に残っているメンション。同じ相手を二重に入れても通知は1回で、本文が「@小川 @小川」と読みにくくなるだけなので、
  // 候補から外す。メンションを消せば再び候補に出る
  // 入力中の `@名前` 自体を既存のメンションと数えないよう、その部分を除いた本文で判定する
  const mentionedTokenIds = React.useMemo(() => {
    const rest = mentionAnchorPos === null || mentionQuery === null
      ? draft
      : draft.slice(0, mentionAnchorPos) + draft.slice(mentionAnchorPos + 1 + mentionQuery.length)
    return survivingMentionTokenIds(rest, insertedMentions)
  }, [draft, insertedMentions, mentionAnchorPos, mentionQuery])

  const mentionCandidates = React.useMemo(() => {
    // 絞り込みに失敗したまま一部の候補だけを出すと、出てこない人が「居ない」ように見える
    if (mentionQuery === null || mentionMembersError) return []
    const q = mentionQuery.toLowerCase()
    type MentionPickerItem = { tokenId: string; displayName: string; kind: 'all' | 'project_members' | 'attr' | 'role' | 'user' }
    // 優先度: @all → @project_members → ユーザー（プロジェクト参加者は呼び出し側で先頭）→ 属性
    // 属性を先に出すと初見ビューポートが属性で埋まりユーザー名を選べないため末尾へ回す。
    const specials: MentionPickerItem[] = []
    const users: MentionPickerItem[] = []
    const attributes: MentionPickerItem[] = []
    const roles: MentionPickerItem[] = []
    if (includeAllMention && ALL_MENTION_LABEL.startsWith(q)) {
      specials.push({ tokenId: ALL_MENTION_ID, displayName: ALL_MENTION_LABEL, kind: 'all' })
    }
    if (includeProjectMembersMention && PROJECT_MEMBERS_MENTION_LABEL.startsWith(q)) {
      specials.push({
        tokenId: PROJECT_MEMBERS_MENTION_ID,
        displayName: PROJECT_MEMBERS_MENTION_LABEL,
        kind: 'project_members',
      })
    }
    for (const member of mentionMembers ?? []) {
      if (member.displayName.toLowerCase().includes(q)) {
        users.push({ tokenId: member.userId, displayName: member.displayName, kind: 'user' })
      }
    }
    for (const attribute of mentionAttributes ?? []) {
      if (attribute.name.toLowerCase().includes(q)) {
        attributes.push({
          tokenId: attributeMentionTokenId(attribute.id),
          displayName: attribute.name,
          kind: 'attr',
        })
      }
    }
    for (const role of mentionRoles ?? []) {
      if (role.name.toLowerCase().includes(q)) {
        roles.push({ tokenId: roleMentionTokenId(role.id), displayName: role.name, kind: 'role' })
      }
    }
    return [...specials, ...users, ...roles, ...attributes].filter(item => !mentionedTokenIds.has(item.tokenId))
  }, [mentionQuery, mentionMembers, mentionMembersError, mentionAttributes, mentionRoles, includeAllMention, includeProjectMembersMention, mentionedTokenIds])

  // 候補が変わったら選択をリセット
  React.useEffect(() => { setSelectedIdx(0) }, [mentionCandidates])

  const detectMention = (val: string, cursorPos: number) => {
    const m = matchMentionQuery(val.slice(0, cursorPos))
    if (m) { setMentionQuery(m.query); setMentionAnchorPos(m.index) }
    else { setMentionQuery(null); setMentionAnchorPos(null) }
  }

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    setIsComposing(false)
    detectMention(e.currentTarget.value, e.currentTarget.selectionStart ?? e.currentTarget.value.length)
  }

  const insertMention = (tokenId: string, displayName: string) => {
    if (mentionAnchorPos === null) return
    const cursor = (textareaRef.current ?? compactInputRef.current)?.selectionStart ?? draft.length
    const newDraft = `${draft.slice(0, mentionAnchorPos)}@${displayName} ${draft.slice(cursor)}`
    setDraft(newDraft)
    onMentionInserted?.(tokenId, displayName)
    setInsertedMentions(prev => [...prev, { tokenId, displayName }])
    setMentionQuery(null)
    setMentionAnchorPos(null)
    const targetPos = mentionAnchorPos + displayName.length + 2
    requestAnimationFrame(() => {
      const el = textareaRef.current ?? compactInputRef.current
      if (el) { el.focus(); el.setSelectionRange(targetPos, targetPos) }
    })
  }

  const handleKeyDownWithMention = (e: React.KeyboardEvent<HTMLTextAreaElement>, fallback: () => void) => {
    if (isImeConfirmingEnter(e, isComposing)) return
    if (mentionCandidates.length > 0) {
      if (e.key === 'Escape') { e.preventDefault(); setMentionQuery(null); return }
      if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIdx(i => (i + 1) % mentionCandidates.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIdx(i => (i - 1 + mentionCandidates.length) % mentionCandidates.length); return }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        const m = mentionCandidates[selectedIdx] ?? mentionCandidates[0]
        if (m) insertMention(m.tokenId, m.displayName)
        return
      }
    } else if (e.key === 'Escape') {
      // メンション候補が無い時の Esc は入力欄から離脱（ブラー）する
      e.preventDefault()
      ;(e.currentTarget as HTMLElement).blur()
      return
    }
    fallback()
  }

  const MentionPicker = (() => {
    const showError = mentionQuery !== null && !!mentionMembersError
    if (!showError && mentionCandidates.length === 0) return null
    const el = textareaRef.current ?? compactInputRef.current
    const rect = el?.getBoundingClientRect()
    const style: React.CSSProperties = rect
      ? { position: 'fixed', bottom: window.innerHeight - rect.top + 6, left: rect.left, width: rect.width, zIndex: 'var(--z-popover)' }
      : { position: 'absolute', bottom: '100%', left: 0, right: 0, marginBottom: 4, zIndex: 'var(--z-dropdown)' }
    if (showError) {
      return (
        <div style={{ ...style, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-lg)' }}>
          <InlineError style={{ flex: 1 }}>{mentionMembersError}</InlineError>
          <button
            type="button"
            aria-label={t('Reload mention suggestions')}
            disabled={isRetryingMentionMembers}
            // 押しても入力欄のフォーカスを奪わない。再読み込み自体は、キーボード操作でも発火する click で行う
            onMouseDown={e => e.preventDefault()}
            onClick={() => onRetryMentionMembers?.()}
            style={{ flexShrink: 0, padding: '4px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-2)', fontSize: 'var(--fs-sm)', fontWeight: 600, fontFamily: 'inherit', cursor: isRetryingMentionMembers ? 'default' : 'pointer', opacity: isRetryingMentionMembers ? 0.5 : 1 }}
          >
            {t('Retry')}
          </button>
        </div>
      )
    }
    return (
      <div style={{ ...style, maxHeight: 240, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-lg)', overflowX: 'hidden', overflowY: 'auto', overscrollBehavior: 'contain' }}>
        {mentionCandidates.map((m, i) => (
          <button key={m.tokenId}
            ref={i === selectedIdx ? node => node?.scrollIntoView?.({ block: 'nearest' }) : undefined}
            onMouseDown={e => { e.preventDefault(); insertMention(m.tokenId, m.displayName) }}
            onMouseEnter={() => setSelectedIdx(i)}
            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', border: 'none', background: i === selectedIdx ? 'var(--accent-soft)' : 'transparent', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}
          >
            <Avatar name={m.displayName} size={22}/>
            <span style={{ fontSize: 'var(--fs-lg)', color: i === selectedIdx ? 'var(--accent)' : 'var(--text-2)', fontWeight: 500 }}>
              @{m.displayName}
              {m.kind !== 'user' ? (
                <span style={{ marginLeft: 6, fontSize: 'var(--fs-xs)', color: 'var(--text-4)', fontWeight: 500 }}>
                  {m.kind === 'all' ? t('Everyone') : m.kind === 'project_members' ? t('Project members') : m.kind === 'role' ? t('Project role') : t('Attribute')}
                </span>
              ) : null}
            </span>
          </button>
        ))}
      </div>
    )
  })()

  // ピッカーで挿入されたメンションをテキストエリア上でハイライト表示するオーバーレイ。
  // textarea とオーバーレイの両方に scrollbar-gutter: stable を付ける。長文で textarea にだけスクロールバーが出ると
  // 内容幅が変わって折り返し位置がずれ、見えている文字とキャレットの位置が食い違うため
  const draftOverlay = React.useMemo(() => {
    if (insertedMentions.length === 0 || !draft) return null
    const sorted = [...new Set(insertedMentions.map(m => m.displayName))].sort((a, b) => b.length - a.length)
    const escaped = sorted.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const re = new RegExp(`@(${escaped.join('|')})(?=[\\s、。！？]|$)`, 'g')
    const nodes: React.ReactNode[] = []
    let last = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(draft)) !== null) {
      if (match.index > last) nodes.push(<span key={`t${last}`} style={{ color: 'var(--text)' }}>{draft.slice(last, match.index)}</span>)
      // ハイライトは文字送り幅を変えない装飾のみにする。padding / fontWeight / fontSize を変えると
      // 透明な実テキスト（キャレット基準）とオーバーレイの表示位置がずれ、メンション後にカーソルがずれて見える
      nodes.push(<span key={`m${match.index}`} style={{ background: 'var(--accent-soft)', color: 'var(--accent)', borderRadius: 4 }}>@{match[1]}</span>)
      last = match.index + match[0]!.length
    }
    if (nodes.length === 0) return null
    if (last < draft.length) nodes.push(<span key="last" style={{ color: 'var(--text)' }}>{draft.slice(last)}</span>)
    return nodes
  }, [draft, insertedMentions])

  const canSend = (draft.trim().length > 0 || pendingAttachments.length > 0) && !isPending && !isUploading

  // 返信開始時に入力欄へフォーカスする
  React.useEffect(() => {
    if (replyTarget) (textareaRef.current ?? compactInputRef.current)?.focus()
  }, [replyTarget])

  const ReplyPreview = replyTarget ? (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: compact ? '6px 10px' : '8px 14px', borderBottom: '1px solid var(--divider)' }}>
      <Icon name="reply" size={13} color="var(--accent)"/>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-2)' }}>{t('Reply to {name}', { name: replyTarget.senderName })}</div>
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {toPlainSnippet(replyTarget.content, id => mentionNames?.get(id)) || t('(Attachment)')}
        </div>
      </div>
      <button onClick={onCancelReply} title={t('Cancel reply')} style={{ border: 'none', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', padding: 2, flexShrink: 0 }}>
        <Icon name="close" size={14}/>
      </button>
    </div>
  ) : null

  const AttachmentPreviews = pendingAttachments.length > 0 || finalizeRetries.length > 0 || isUploading ? (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: compact ? '6px 10px 0' : '6px 14px 0' }}>
      {pendingAttachments.map(a => (
        <div key={a.fileId} style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
          {isImageMime(a.mimeType) && a.previewUrl ? (
            <img src={a.previewUrl} alt={a.fileName} style={{ width: 56, height: 56, borderRadius: 6, objectFit: 'cover', display: 'block' }} />
          ) : (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 8, background: 'var(--card-2)', border: '1px solid var(--border)', color: 'var(--text-2)', fontSize: 'var(--fs-md)', maxWidth: 240 }}>
              <FileTypeIcon mimeType={a.mimeType} fileName={a.fileName} width={28} height={32}/>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.fileName}</span>
            </div>
          )}
          <button
            onClick={() => onRemoveAttachment(a.fileId)}
            style={{
              position: 'absolute', top: -4, right: -4,
              width: 16, height: 16, borderRadius: '50%',
              background: 'var(--text-3)', border: 'none',
              color: 'var(--bg)', fontSize: 'var(--fs-2xs)', fontWeight: 600,
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontFamily: 'inherit', lineHeight: 1,
            }}
          >✕</button>
        </div>
      ))}
      {finalizeRetries.map(item => (
        <div key={item.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 8px', borderRadius: 8, background: 'var(--red-soft)', color: 'var(--red-text)', fontSize: 'var(--fs-sm)', maxWidth: 340 }}>
          <span style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.file.name}: {item.error}</span>
          <button type="button" className="btn btn-xs" disabled={item.isRetrying} onClick={() => onRetryFinalize(item.id)}>{item.isRetrying ? t('Uploading...') : t('Retry')}</button>
          <button type="button" aria-label={t('Remove {name}', { name: item.file.name })} disabled={item.isRetrying} onClick={() => onRemoveFinalizeRetry(item.id)} style={{ border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer' }}>✕</button>
        </div>
      ))}
      {isUploading && (
        <div style={{ width: 56, height: 56, borderRadius: 6, background: 'var(--card-2)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-4)', fontSize: 'var(--fs-2xl)', flexShrink: 0 }}>
          {uploadProgress !== null ? <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{uploadProgress}%</span> : '⋯'}
        </div>
      )}
    </div>
  ) : null

  const makeFileHandler = () => (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length > 0) { onFilesSelect(files); e.target.value = '' }
  }

  const hiddenFileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept={fileAccept}
      multiple
      style={{ display: 'none' }}
      onChange={makeFileHandler()}
    />
  )

  const hiddenImageInput = (
    <input
      ref={imageInputRef}
      type="file"
      accept="image/*"
      multiple
      style={{ display: 'none' }}
      onChange={makeFileHandler()}
    />
  )

  const hiddenDocInput = (
    <input
      ref={docInputRef}
      type="file"
      multiple
      style={{ display: 'none' }}
      onChange={makeFileHandler()}
    />
  )

  if (compact) {
    return (
      <div style={{ padding: '8px 12px 12px', borderTop: '1px solid var(--divider)', position: 'relative' }} {...dropHandlers}>
        {hiddenFileInput}
        {sendError && (
          <InlineError variant="box" onDismiss={() => setSendError(null)} style={{ marginBottom: 6, fontSize: 'var(--fs-sm)' }}>{sendError}</InlineError>
        )}
        {sendKeyError && (
          <InlineError variant="box" onDismiss={dismissSendKeyError} style={{ marginBottom: 6, fontSize: 'var(--fs-sm)' }}>{sendKeyError}</InlineError>
        )}
        {isDragOver && (
          <div style={{ position: 'absolute', inset: 6, zIndex: 10, borderRadius: 10, background: 'var(--accent-soft)', border: '2px dashed var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
            <span style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--accent)' }}>{t('Drop files to upload')}</span>
          </div>
        )}
        <div style={{ background: 'var(--card-2)', border: `1px solid ${sendError || sendKeyError ? 'var(--red)' : 'var(--border)'}`, borderRadius: 10, overflow: 'hidden' }}>
          {ReplyPreview}
          {AttachmentPreviews}
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, padding: '7px 10px' }}>
            <div style={{ flex: 1, position: 'relative' }}>
              {MentionPicker}
              {typeof placeholder !== 'string' && !draft && (
                <div style={{ position: 'absolute', top: 2, left: 0, right: 0, pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-4)', fontSize: 'var(--fs-md)' }}>
                  {placeholder}
                </div>
              )}
              {draftOverlay && (
                <div ref={overlayRef} aria-hidden style={{ position: 'absolute', top: 0, left: 0, right: 0, padding: '2px 0', fontSize: 'var(--fs-md)', fontFamily: 'inherit', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', pointerEvents: 'none', overflow: 'hidden', scrollbarGutter: 'stable', maxHeight: 240 }}>
                  {draftOverlay}
                </div>
              )}
              <textarea
                ref={compactInputRef}
                value={draft}
                onChange={e => { setDraft(e.target.value); detectMention(e.target.value, e.target.selectionStart ?? e.target.value.length) }}
                onCompositionStart={() => setIsComposing(true)}
                onCompositionEnd={handleCompositionEnd}
                onKeyDown={e => handleKeyDownWithMention(e, () => {
                  if (e.key !== 'Enter') return
                  if (isImeConfirmingEnter(e, isComposing)) return
                  if (!shouldSendChatOnEnter(e.key, activeSendKeyMode, e)) return
                  e.preventDefault()
                  send()
                })}
                onPaste={handlePaste}
                onScroll={draftOverlay ? e => { if (overlayRef.current) overlayRef.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop } : undefined}
                placeholder={typeof placeholder === 'string' ? placeholder : ''}
                rows={1}
                style={{ width: '100%', border: 'none', background: 'transparent', resize: 'none', fontSize: 'var(--fs-md)', color: draftOverlay ? 'transparent' : 'var(--text)', caretColor: 'var(--text)', outline: 'none', fontFamily: 'inherit', lineHeight: 1.5, padding: '2px 0', minHeight: 20, maxHeight: 240, boxSizing: 'border-box', scrollbarGutter: 'stable' }}
              />
            </div>
            <button onClick={() => fileInputRef.current?.click()} style={{ border: 'none', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', padding: 2 }}>
              <Icon name="paperclip" size={15}/>
            </button>
            <button onClick={onCreateTextFile} style={{ border: 'none', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', padding: 2 }}>
              <Icon name="file-text" size={15}/>
            </button>
            {appEntryButtons}
            <button type="button" role="switch" aria-label={t('Enter to send')} aria-checked={activeSendKeyMode === 'enter'} onClick={toggleSendKeyMode} style={{ border: 'none', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', padding: 2, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span aria-hidden="true" style={{ width: 25, height: 14, borderRadius: 999, padding: 2, background: activeSendKeyMode === 'enter' ? 'var(--accent)' : 'var(--border-2)', display: 'inline-flex', alignItems: 'center', justifyContent: activeSendKeyMode === 'enter' ? 'flex-end' : 'flex-start' }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--card)' }}/>
              </span>
              <span style={{ fontSize: 'var(--fs-xs)', whiteSpace: 'nowrap' }}>{t('Enter to send')}</span>
            </button>
            <button onClick={send} disabled={!canSend} style={{ width: 28, height: 28, borderRadius: 8, border: 'none', background: canSend ? 'var(--accent)' : 'var(--border-2)', color: canSend ? 'var(--on-accent)' : 'var(--text-4)', cursor: canSend ? 'pointer' : 'default', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background .12s' }}>
              <Icon name="send" size={13}/>
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{ padding: '8px 24px 18px', background: 'var(--bg)', position: 'relative' }} {...dropHandlers}>
      {hiddenFileInput}
      {hiddenImageInput}
      {hiddenDocInput}
      {sendError && (
        <InlineError variant="box" onDismiss={() => setSendError(null)} style={{ marginBottom: 6 }}>{sendError}</InlineError>
      )}
      {sendKeyError && (
        <InlineError variant="box" onDismiss={dismissSendKeyError} style={{ marginBottom: 6 }}>{sendKeyError}</InlineError>
      )}
      {isDragOver && (
        <div style={{ position: 'absolute', inset: '8px 24px 18px', zIndex: 10, borderRadius: 12, background: 'var(--accent-soft)', border: '2px dashed var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
          <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--accent)' }}>{t('Drop files to upload')}</span>
        </div>
      )}
      <div style={{ background: 'var(--card)', border: `1px solid ${sendError || sendKeyError ? 'var(--red)' : 'var(--border-2)'}`, borderRadius: 12, boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
        {/* スマホ幅ではラベル付きのボタンが1行に収まらないため、アイコンだけにする（折り返しは念のため残す） */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, padding: '6px 14px 6px 10px', borderBottom: '1px solid var(--divider)' }}>
          <button onClick={() => imageInputRef.current?.click()} aria-label={t('Image')} title={t('Image')} style={{ border: 'none', background: 'transparent', padding: isMobile ? '4px 6px' : '4px 8px', borderRadius: 5, color: 'var(--text-3)', fontSize: 'var(--fs-sm)', fontWeight: 500, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}>
            <Icon name="image" size={isMobile ? 15 : 13}/>{!isMobile && <> {t('Image')}</>}
          </button>
          <button onClick={() => docInputRef.current?.click()} aria-label={t('Files')} title={t('Files')} style={{ border: 'none', background: 'transparent', padding: isMobile ? '4px 6px' : '4px 8px', borderRadius: 5, color: 'var(--text-3)', fontSize: 'var(--fs-sm)', fontWeight: 500, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}>
            <Icon name="paperclip" size={isMobile ? 15 : 13}/>{!isMobile && <> {t('Files')}</>}
          </button>
          <button onClick={onCreateTextFile} aria-label={t('Text file')} title={t('Text file')} style={{ border: 'none', background: 'transparent', padding: isMobile ? '4px 6px' : '4px 8px', borderRadius: 5, color: 'var(--text-3)', fontSize: 'var(--fs-sm)', fontWeight: 500, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}>
            <Icon name="file-text" size={isMobile ? 15 : 13}/>{!isMobile && <> {t('Text file')}</>}
          </button>
          {appEntryButtons}
          <button type="button" role="switch" aria-label={t('Enter to send')} aria-checked={activeSendKeyMode === 'enter'} onClick={toggleSendKeyMode} style={{ marginLeft: 'auto', border: 'none', background: 'transparent', padding: '4px 0 4px 8px', borderRadius: 5, color: 'var(--text-3)', fontSize: 'var(--fs-sm)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'inherit' }}>
            <span aria-hidden="true" style={{ width: 25, height: 14, borderRadius: 999, padding: 2, background: activeSendKeyMode === 'enter' ? 'var(--accent)' : 'var(--border-2)', display: 'inline-flex', alignItems: 'center', justifyContent: activeSendKeyMode === 'enter' ? 'flex-end' : 'flex-start' }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--card)' }}/>
            </span>
            {t('Enter to send')}
          </button>
        </div>
        {ReplyPreview}
        {AttachmentPreviews}
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, padding: '10px 14px 12px' }}>
          <div style={{ flex: 1, position: 'relative' }}>
            {MentionPicker}
            {typeof placeholder !== 'string' && !draft && (
              <div style={{ position: 'absolute', top: 2, left: 0, right: 0, pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-4)', fontSize: 'var(--fs-lg)' }}>
                {placeholder}
              </div>
            )}
            {draftOverlay && (
              <div ref={overlayRef} aria-hidden style={{ position: 'absolute', top: 0, left: 0, right: 0, padding: '2px 0', fontSize: 'var(--fs-lg)', fontFamily: 'inherit', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', pointerEvents: 'none', overflow: 'hidden', scrollbarGutter: 'stable', maxHeight: 320 }}>
                {draftOverlay}
              </div>
            )}
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={e => { setDraft(e.target.value); detectMention(e.target.value, e.target.selectionStart ?? e.target.value.length) }}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={handleCompositionEnd}
              onKeyDown={e => handleKeyDownWithMention(e, () => {
                if (e.key !== 'Enter') return
                if (isImeConfirmingEnter(e, isComposing)) return
                if (!shouldSendChatOnEnter(e.key, activeSendKeyMode, e)) return
                e.preventDefault()
                send()
              })}
              onPaste={handlePaste}
              onScroll={draftOverlay ? e => { if (overlayRef.current) overlayRef.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop } : undefined}
              placeholder={typeof placeholder === 'string' ? placeholder : ''}
              rows={1}
              style={{ width: '100%', border: 'none', background: 'transparent', resize: 'none', fontSize: 'var(--fs-lg)', color: draftOverlay ? 'transparent' : 'var(--text)', caretColor: 'var(--text)', outline: 'none', fontFamily: 'inherit', lineHeight: 1.5, padding: '2px 0', minHeight: 22, maxHeight: 320, boxSizing: 'border-box', scrollbarGutter: 'stable' }}
            />
          </div>
          <button onClick={send} disabled={!canSend} style={{ width: 30, height: 30, borderRadius: 8, border: 'none', background: canSend ? 'var(--accent)' : 'var(--border-2)', color: canSend ? 'var(--on-accent)' : 'var(--text-4)', cursor: canSend ? 'pointer' : 'default', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background .12s' }}>
            <Icon name="send" size={13}/>
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Private AI nudge ─────────────────────────────────────────────

const AiNudgeCard = ({
  nudge,
  feedbackPending,
  completing,
  onFeedback,
  onComplete,
}: {
  nudge: AiNudgeDto
  feedbackPending: boolean
  completing: boolean
  onFeedback: (feedback: 'later' | 'not_helpful') => void
  onComplete: () => void
}) => {
  const t = useT()
  return (
  <article
    data-nudge-id={nudge.id}
    style={{ margin: '10px 16px', padding: '12px 14px', borderRadius: 10, border: '1px solid var(--accent-border)', background: 'var(--accent-soft)' }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7 }}>
      <div style={{ width: 26, height: 26, borderRadius: 8, background: 'var(--accent)', color: 'var(--on-accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <Icon name="sparkles" size={14}/>
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text)' }}>AI PMO · {nudge.title}</div>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--accent-text)', marginTop: 1 }}>{t('Only you can see this message')}</div>
      </div>
      <time style={{ marginLeft: 'auto', alignSelf: 'flex-start', fontSize: 'var(--fs-xs)', color: 'var(--text-4)', whiteSpace: 'nowrap' }}>
        {formatChatMessageTime(nudge.createdAt)}
      </time>
    </div>
    <div style={{ fontSize: 'var(--fs-md)', lineHeight: 1.6, color: 'var(--text-2)', whiteSpace: 'pre-wrap' }}>{nudge.body}</div>
    <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
      {nudge.taskId && (
        <a
          href={`/tasks?taskId=${encodeURIComponent(nudge.taskId)}`}
          className="btn btn-ghost"
          style={{ height: 28, padding: '0 9px', fontSize: 'var(--fs-sm)', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none' }}
        >
          <Icon name="external-link" size={11}/> {t('Open task')}
        </a>
      )}
      {nudge.taskId && (
        <button className="btn btn-ghost" style={{ height: 28, padding: '0 9px', fontSize: 'var(--fs-sm)' }} onClick={onComplete} disabled={completing || feedbackPending}>
          {completing ? t('Updating…') : t('Mark complete')}
        </button>
      )}
      <button className="btn btn-ghost" style={{ height: 28, padding: '0 9px', fontSize: 'var(--fs-sm)' }} onClick={() => onFeedback('later')} disabled={feedbackPending || completing}>
        {t('Later')}
      </button>
      <button className="btn btn-ghost" style={{ height: 28, padding: '0 9px', fontSize: 'var(--fs-sm)' }} onClick={() => onFeedback('not_helpful')} disabled={feedbackPending || completing}>
        {t('This is fine')}
      </button>
    </div>
  </article>
  )
}

export const MESSAGE_TIMELINE_END_THRESHOLD = 80

export function isNearMessageTimelineEnd({
  scrollHeight,
  scrollTop,
  clientHeight,
}: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>) {
  return scrollHeight - scrollTop - clientHeight <= MESSAGE_TIMELINE_END_THRESHOLD
}

/**
 * タイムラインの内容が変わったとき末尾へ追従するか。
 * - 初期位置決め（未読位置・リンク先）の直後は、その実測位置を尊重する
 * - 増えた後の位置で測ると長文1件で閾値を超えて追従しなくなるため、増える前に末尾にいたかで判断する
 * - 最新メッセージが自分の送信に変わったときは、読み返し中でも末尾へ移す（AI ナッジの増減だけでは移さない）
 */
export function shouldFollowLatestMessage({
  justPositioned,
  isNearEnd,
  wasAtLatest,
  latestChanged,
  latestSenderId,
  currentUserId,
}: {
  justPositioned: boolean
  isNearEnd: boolean
  wasAtLatest: boolean
  latestChanged: boolean
  latestSenderId: string | undefined
  currentUserId: string | undefined
}) {
  if (justPositioned) return isNearEnd
  if (wasAtLatest || isNearEnd) return true
  return latestChanged && currentUserId !== undefined && latestSenderId === currentUserId
}

function useMessageTimelineScroll({
  channelId,
  messages,
  latestMessageId,
  currentUserId,
  nudgeCount,
  hasOlderMessages,
  isLoadingOlder,
  loadOlder,
  initialPositioned,
}: {
  channelId: string | null
  messages: Array<{ id: string; senderId?: string | null }>
  latestMessageId: string | undefined
  currentUserId: string | undefined
  nudgeCount: number
  hasOlderMessages: boolean
  isLoadingOlder: boolean
  loadOlder: () => Promise<boolean>
  initialPositioned: boolean
}) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const pendingPrependScrollRef = React.useRef<{ scrollTop: number; scrollHeight: number } | null>(null)
  const [isAtLatest, setIsAtLatest] = React.useState(true)
  // 内容が増える直前に末尾にいたか。スクロール時にだけ更新し、描画後の高さでは上書きしない
  const wasAtLatestRef = React.useRef(true)

  React.useEffect(() => {
    wasAtLatestRef.current = true
    setIsAtLatest(true)
  }, [channelId])

  React.useLayoutEffect(() => {
    const pending = pendingPrependScrollRef.current
    const el = scrollRef.current
    if (!pending || !el) return
    el.scrollTop = pending.scrollTop + (el.scrollHeight - pending.scrollHeight)
    pendingPrependScrollRef.current = null
  }, [messages])

  const followedLatestMessageIdRef = React.useRef<string | undefined>(undefined)
  const wasPositionedRef = React.useRef(false)

  React.useEffect(() => {
    const el = scrollRef.current
    if (!initialPositioned) wasPositionedRef.current = false
    if (!el || !initialPositioned || pendingPrependScrollRef.current) return
    const justPositioned = !wasPositionedRef.current
    wasPositionedRef.current = true
    const latestChanged = followedLatestMessageIdRef.current !== latestMessageId
    followedLatestMessageIdRef.current = latestMessageId
    const follow = shouldFollowLatestMessage({
      justPositioned,
      isNearEnd: isNearMessageTimelineEnd(el),
      wasAtLatest: wasAtLatestRef.current,
      latestChanged,
      latestSenderId: messages.find(m => m.id === latestMessageId)?.senderId ?? undefined,
      currentUserId,
    })
    if (follow) el.scrollTop = el.scrollHeight
    wasAtLatestRef.current = follow
    setIsAtLatest(follow)
    // messages は送信者の参照のみ。過去ページの読み込みで追従させないよう依存に含めない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPositioned, latestMessageId, nudgeCount])

  const handleMessageScroll = React.useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const isNearEnd = isNearMessageTimelineEnd(el)
    wasAtLatestRef.current = isNearEnd
    setIsAtLatest(isNearEnd)
    if (el.scrollTop > MESSAGE_TIMELINE_END_THRESHOLD || !hasOlderMessages || isLoadingOlder) return
    pendingPrependScrollRef.current = { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight }
    void loadOlder().then(loaded => {
      if (!loaded) pendingPrependScrollRef.current = null
    })
  }, [hasOlderMessages, isLoadingOlder, loadOlder])

  const scrollToLatest = React.useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (prefersReducedMotion || typeof el.scrollTo !== 'function') {
      el.scrollTop = el.scrollHeight
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
    wasAtLatestRef.current = true
    setIsAtLatest(true)
  }, [])

  return { scrollRef, handleMessageScroll, showScrollToLatest: !isAtLatest, scrollToLatest }
}

const UnreadDivider = () => {
  const t = useT()
  return (
    <div data-unread-divider role="separator" aria-label={t('Unread from here')} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 16px', color: 'var(--accent-text)', fontSize: 'var(--fs-sm)', fontWeight: 600 }}>
      <span style={{ flex: 1, height: 1, background: 'var(--accent)' }} />
      {t('Unread from here')}
      <span style={{ flex: 1, height: 1, background: 'var(--accent)' }} />
    </div>
  )
}

// ─── ChatThread ───────────────────────────────────────────────────

export const ChatThread = ({ channelId, channelName, isPrivate, isDm, compact, isMobile, targetMessage, initialUnreadPosition = false, onMoveToThread, moveSelection, onMessageNotInChannel, onOpenMember }: {
  channelId: string | null
  channelName?: string
  isPrivate?: boolean
  /** DM ではグループ/属性メンションを展開しないためピッカーから外す */
  isDm?: boolean
  compact?: boolean
  isMobile?: boolean
  targetMessage?: { id: string } | null
  initialUnreadPosition?: boolean
  /** 渡すとメッセージのメニューに「スレッドに切り出す」を出す。親ワークスペースチャンネルの member 以上にだけ渡す */
  onMoveToThread?: (message: MoveSourceMessage) => void
  /** 切り出すメッセージの選択モード。渡している間はチェックボックスと確認バーを出し、入力欄は隠す */
  moveSelection?: {
    selectedIds: ReadonlySet<string>
    onToggle: (message: MoveSourceMessage) => void
    onConfirm: () => void
    onCancel: () => void
  }
  /** ジャンプ先のメッセージがこのチャンネルに無かったとき（別チャンネルへ移された可能性）に呼ばれる */
  onMessageNotInChannel?: (messageId: string) => void
  /** 渡すとメッセージのアバターから送信者のメンバー詳細を開ける */
  onOpenMember?: (userId: string) => void
}) => {
  const t = useT()
  const [draft, setDraft] = React.useState('')
  const [sendError, setSendError] = React.useState<string | null>(null)
  const [isComposing, setIsComposing] = React.useState(false)
  const [pendingAttachments, setPendingAttachments] = React.useState<PendingAttachment[]>([])
  const [finalizeRetries, setFinalizeRetries] = React.useState<FinalizeRetryAttachment[]>([])
  const uploadScopeRef = React.useRef({ channelId })
  if (uploadScopeRef.current.channelId !== channelId) uploadScopeRef.current = { channelId }
  const [isUploading, setIsUploading] = React.useState(false)
  const [uploadProgress, setUploadProgress] = React.useState<number | null>(null)
  const [showTextFileDialog, setShowTextFileDialog] = React.useState(false)
  const [replyTarget, setReplyTarget] = React.useState<ReplyToDto | null>(null)
  // ジャンプ/ハイライト対象（パーマリンク・検索・引用バークリックで設定される）
  const [highlightId, setHighlightId] = React.useState<string | null>(null)
  const [lightboxIndex, setLightboxIndex] = React.useState<number | null>(null)
  const [focusedMsgIdx, setFocusedMsgIdx] = React.useState(-1)
  const [completingNudgeId, setCompletingNudgeId] = React.useState<string | null>(null)
  const [nudgeActionError, setNudgeActionError] = React.useState<string | null>(null)
  const [jumpMessageId, setJumpMessageId] = React.useState<string | null>(null)
  const [showLatestMessages, setShowLatestMessages] = React.useState(false)
  const [initialPositioned, setInitialPositioned] = React.useState(false)
  // 開くとすぐ既読になり、取り直すと未読なしになるため、開いた時点の既読位置を表示中は固定する
  const [openedReadPosition, setOpenedReadPosition] = React.useState<ChannelReadPosition | null>(null)
  const pendingDraftRef = React.useRef('')
  const queryClient = useQueryClient()
  const { mutateAsync: blockChatUser } = useBlockChatUser()
  // 挿入順のリスト。同名ラベルが衝突しても出現順で正しい tokenId に変換できる
  const mentionInsertionsRef = React.useRef<{ tokenId: string; displayName: string }[]>([])
  // Ref to latest draft state for cleanup-time saves (avoids stale closure)
  const latestDraftRef = React.useRef({ draft: '', pendingAttachments: [] as PendingAttachment[] })
  latestDraftRef.current = { draft, pendingAttachments }

  const persistDraft = React.useCallback((id: string, text: string, attachments: PendingAttachment[]) => {
    const key = chatDraftKey(id)
    const payload: PersistedDraft = {
      text,
      attachments: attachments.map(({ previewUrl: _url, ...rest }) => rest),
    }
    if (payload.text || payload.attachments.length > 0) {
      localStorage.setItem(key, JSON.stringify(payload))
    } else {
      localStorage.removeItem(key)
    }
  }, [])

  // channelId 切り替え時: 旧チャンネルのドラフトを保存し、新チャンネルのドラフトを復元
  React.useEffect(() => {
    setIsUploading(false)
    if (!channelId) {
      setDraft('')
      setPendingAttachments([])
      setFinalizeRetries([])
      return
    }
    const saved = localStorage.getItem(chatDraftKey(channelId))
    if (saved) {
      try {
        const parsed: PersistedDraft = JSON.parse(saved)
        setDraft(parsed.text ?? '')
        // blob URL は復元不可なので空文字にしてファイル名表示にフォールバック
        setPendingAttachments((parsed.attachments ?? []).map(a => ({ ...a, previewUrl: '' })))
      } catch {
        setDraft('')
        setPendingAttachments([])
      }
    } else {
      setDraft('')
      setPendingAttachments([])
    }
    mentionInsertionsRef.current = []
    setFinalizeRetries([])
    return () => {
      const { draft: d, pendingAttachments: p } = latestDraftRef.current
      persistDraft(channelId, d, p)
    }
  }, [channelId, persistDraft])

  // 300ms デバウンスで自動保存（ページリロード対策）
  React.useEffect(() => {
    if (!channelId) return
    const timer = setTimeout(() => persistDraft(channelId, draft, pendingAttachments), 300)
    return () => clearTimeout(timer)
  }, [channelId, draft, pendingAttachments, persistDraft])

  const onMentionInserted = React.useCallback((tokenId: string, displayName: string) => {
    mentionInsertionsRef.current.push({ tokenId, displayName })
  }, [])

  // 保存形式は canonical な `<@tokenId>`。表示名は read 時に解決するため本文に焼き込まない。
  // 同名ラベルは挿入順に「先頭から1件ずつ」置換し、後勝ちの Map 衝突を避ける。
  const transformContent = (text: string): string =>
    encodeInsertedMentions(text, mentionInsertionsRef.current, ({ tokenId }) => `<@${tokenId}>`)

  const { data: currentUser } = useCurrentUser()
  // 閲覧のみ（viewer）は投稿欄と書き込み操作を出さない。判定の正はサーバー（getAuthContext が拒否する）
  const readOnly = currentUser?.wsRole === 'viewer'
  // 表示中のチャットだけ channel トピックを購読する（画面外のチャンネルは user トピックで届く）
  useRealtimeChannel(channelId)
  const latestMessagesQuery = useChannelMessages(channelId)
  const initialMessageQuery = useChannelInitialMessage(channelId)
  const readPosition = openedReadPosition ?? initialMessageQuery.data
  const latestMessages = latestMessagesQuery.data ?? EMPTY_MESSAGES
  // 既読位置の取得より先に既読化すると「ここから未読」の線を出せないため、未読位置から開かない場合も待つ
  const initialPositionReady = !!openedReadPosition
    || (initialMessageQuery.isFetched && !initialMessageQuery.isFetching)
  const requestedMessageId = !initialUnreadPosition || showLatestMessages
    ? null
    : jumpMessageId ?? targetMessage?.id ?? readPosition?.messageId ?? null
  const needsHistory = !!requestedMessageId
    && latestMessagesQuery.isSuccess
    && !latestMessages.some(message => message.id === requestedMessageId)
  const historyMessageId = needsHistory ? requestedMessageId : null
  const historyMessagesQuery = useChannelMessageHistory(channelId, historyMessageId)
  const historyUnavailable = needsHistory
    && historyMessagesQuery.isFetched
    && historyMessagesQuery.data?.length === 0
  const isHistoryView = needsHistory && !historyUnavailable
  const historyMessages = historyMessagesQuery.data ?? EMPTY_MESSAGES
  const messages = React.useMemo(
    () => isHistoryView ? historyMessages : latestMessages,
    [historyMessages, isHistoryView, latestMessages],
  )
  const isLoading = latestMessagesQuery.isLoading
    || !initialPositionReady
    || (isHistoryView && historyMessagesQuery.isLoading)
  const isError = latestMessagesQuery.isError
    || (initialUnreadPosition && !targetMessage && !openedReadPosition && initialMessageQuery.isError)
    || historyMessagesQuery.isError
  const messagesError = latestMessagesQuery.error
  const { data: nudges = EMPTY_LIST, isError: nudgesError } = useAiNudges(channelId)
  const nudgeFeedback = useAiNudgeFeedback(channelId)
  // アクセス権のないチャンネル（参加外プロジェクトのゲスト等）は 403 を返す。
  // 生のエラーではなく「参加していない」ことを明示する案内を出す。
  const isAccessDenied = messagesError instanceof ChannelMessagesError && messagesError.status === 403
  const wsMembersQuery = useWorkspaceMembers()
  const chMembersQuery = useChannelMembers(channelId)
  const projectChannelsQuery = useProjectChannels()
  const { data: wsMembers = EMPTY_LIST } = wsMembersQuery
  const { data: chMemberIds = EMPTY_LIST } = chMembersQuery
  const { data: projectChannels = EMPTY_LIST, isSuccess: projectChannelsResolved } = projectChannelsQuery
  // このチャンネルがプロジェクトチャンネルなら projectId を引く（メンション候補の絞り込み用）
  const projectId = React.useMemo(
    () => projectChannels.find(c => c.channelId === channelId)?.projectId ?? null,
    [projectChannels, channelId],
  )
  const projectMembersQuery = useProjectMembers(projectId)
  const { data: projectMembers = EMPTY_LIST } = projectMembersQuery
  const sendMutation = useSendChannelMessage(channelId, currentUser)
  const reactMutation = useToggleMessageReaction(channelId, currentUser)
  const bookmarkMutation = useToggleBookmark(channelId)
  const editMutation = useEditMessage(channelId)
  const deleteMutation = useDeleteMessage(channelId)
  const markChannelRead = useMarkChannelRead()
  const markChannelReadFn = markChannelRead.mutate
  const lastReadMessageIdRef = React.useRef<string | null>(null)
  const pendingInitialReadRef = React.useRef(false)
  const previousChannelIdRef = React.useRef(channelId)
  const ensureMessageLoaded = useEnsureMessageLoaded(channelId)
  const { loadOlder, hasMore: hasOlderMessages, isLoadingOlder, error: loadOlderError } = useLoadOlderChannelMessages(channelId, isHistoryView ? historyMessageId : null)
  // 最新100件の再取得では件数が変わらないことがあるため、末尾の入れ替わりも追跡する。
  const latestMessageId = latestMessages[latestMessages.length - 1]?.id
  const displayedLatestMessageId = messages[messages.length - 1]?.id

  const timeline = React.useMemo(() => [
    ...messages.map((message, index) => ({ kind: 'message' as const, createdAt: message.createdAt, message, messageIndex: index })),
    ...nudges.map(nudge => ({ kind: 'nudge' as const, createdAt: nudge.createdAt, nudge })),
  ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()), [messages, nudges])
  const { scrollRef, handleMessageScroll, showScrollToLatest, scrollToLatest } = useMessageTimelineScroll({
    channelId,
    messages,
    latestMessageId: displayedLatestMessageId,
    currentUserId: currentUser?.id,
    nudgeCount: nudges.length,
    hasOlderMessages,
    isLoadingOlder,
    loadOlder,
    initialPositioned,
  })

  // 画面幅ではなくメッセージ欄の幅で決める（一覧や詳細パネルの幅を変えると、同じ画面幅でも余白が変わるため）
  const [showReactionNames, setShowReactionNames] = React.useState(false)
  React.useLayoutEffect(() => {
    const el = scrollRef.current
    if (isMobile || !el || typeof ResizeObserver === 'undefined') return
    const update = () => setShowReactionNames(el.clientWidth >= REACTION_NAMES_MIN_THREAD_WIDTH)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [isMobile, scrollRef])

  const handleScrollToLatest = React.useCallback(() => {
    if (isHistoryView) {
      setShowLatestMessages(true)
      return
    }
    scrollToLatest()
  }, [isHistoryView, scrollToLatest])

  const leaveHistoryView = React.useCallback(() => {
    if (isHistoryView) setShowLatestMessages(true)
  }, [isHistoryView])

  React.useLayoutEffect(() => {
    if (showLatestMessages && initialPositioned) scrollToLatest()
  }, [initialPositioned, scrollToLatest, showLatestMessages])

  const handleNudgeFeedback = React.useCallback((id: string, feedback: 'later' | 'not_helpful') => {
    setNudgeActionError(null)
    nudgeFeedback.mutate({ id, feedback }, {
      onError: error => setNudgeActionError((error as Error).message),
  }, )
    },
    [nudgeFeedback],
  )

  const handleCompleteNudgeTask = React.useCallback(async (nudge: AiNudgeDto) => {
    if (!nudge.taskId) return
    setCompletingNudgeId(nudge.id)
    setNudgeActionError(null)
    try {
      const res = await fetchWithAuth(`/api/tasks/${nudge.taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'done' }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string }
        throw new Error(data.error ?? t('Could not update the task'))
      }
      // 共通タスクAPIが紐づくactiveナッジもresolvedにし、ベル通知を削除する。
      queryClient.setQueryData<AiNudgeDto[]>(aiNudgeQueryKey(channelId), current =>
        current?.filter(item => item.id !== nudge.id) ?? [])
      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
    } catch (error) {
      setNudgeActionError((error as Error).message)
    } finally {
      setCompletingNudgeId(null)
    }
  }, [channelId, queryClient, t])

  // 初期表示対象がDOMへ反映されてから、その時点の最新メッセージまでを既読にする。
  React.useLayoutEffect(() => {
    const el = scrollRef.current
    if (initialPositioned || !channelId || !el || isLoading || isError) return

    if (requestedMessageId) {
      const target = el.querySelector<HTMLElement>(`[data-message-id="${requestedMessageId}"]`)
      if (target) {
        const divider = target.previousElementSibling
        const start = divider?.hasAttribute('data-unread-divider') ? divider : target
        start.scrollIntoView({ block: 'start' })
      } else if (isHistoryView) {
        return
      } else {
        // 対象が削除済み・取得不能なら、取得できた範囲の先頭へフォールバックする。
        el.scrollTop = 0
      }
    } else {
      el.scrollTop = el.scrollHeight
    }

    setInitialPositioned(true)
    setOpenedReadPosition(initialMessageQuery.data ?? { messageId: null, firstUnreadMessageId: null })
    const latestMessageId = latestMessages[latestMessages.length - 1]?.id
    if (!latestMessageId || latestMessageId.startsWith('optimistic-')) return
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      pendingInitialReadRef.current = true
      return
    }
    lastReadMessageIdRef.current = latestMessageId
    markChannelReadFn(channelId)
  }, [
    channelId,
    initialPositioned,
    initialMessageQuery.data,
    isError,
    isHistoryView,
    isLoading,
    latestMessages,
    markChannelReadFn,
    requestedMessageId,
    scrollRef,
  ])

  React.useEffect(() => {
    if (!channelId || typeof document === 'undefined') return
    const markPendingInitialRead = () => {
      if (!pendingInitialReadRef.current || document.visibilityState !== 'visible') return
      pendingInitialReadRef.current = false
      if (latestMessageId) lastReadMessageIdRef.current = latestMessageId
      markChannelReadFn(channelId)
    }
    document.addEventListener('visibilitychange', markPendingInitialRead)
    markPendingInitialRead()
    return () => document.removeEventListener('visibilitychange', markPendingInitialRead)
  }, [channelId, latestMessageId, markChannelReadFn])

  // 空のチャンネルでも、最新の取得が終わって空と確定したら一度だけ既読にする。削除で空になったチャンネルに
  // 残った未読メンション数を数え直すため。空のキャッシュを取り直している間は、未表示の新着まで既読にしないよう待つ。
  const latestMessagesSettled = latestMessagesQuery.isSuccess && !latestMessagesQuery.isFetching
  React.useEffect(() => {
    if (!channelId || !initialPositioned || isHistoryView || latestMessageId || !latestMessagesSettled) return
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
    const emptyReadKey = `empty:${channelId}`
    if (lastReadMessageIdRef.current === emptyReadKey) return
    lastReadMessageIdRef.current = emptyReadKey
    markChannelReadFn(channelId)
  }, [channelId, initialPositioned, isHistoryView, latestMessageId, latestMessagesSettled, markChannelReadFn])

  // 最新表示中に新着が届いたら自動で既読化する。履歴表示中・タブ非表示時は既読にしない。
  React.useEffect(() => {
    if (!channelId || !initialPositioned) return
    if (initialUnreadPosition && (isHistoryView || showScrollToLatest)) return
    if (!latestMessageId || latestMessageId.startsWith('optimistic-')) return
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
    if (lastReadMessageIdRef.current === latestMessageId) return
    lastReadMessageIdRef.current = latestMessageId
    markChannelReadFn(channelId)
  }, [channelId, initialPositioned, initialUnreadPosition, isHistoryView, latestMessageId, markChannelReadFn, showScrollToLatest])

  const handleCheckboxToggle = React.useCallback(async (messageId: string, index: number, checked: boolean) => {
    leaveHistoryView()
    try {
      const res = await fetchWithAuth(`/api/messages/${messageId}/checkbox`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index, checked }),
      })
      if (res.ok) {
        await queryClient.invalidateQueries({ queryKey: chatQueryKeys.messages(channelId) })
      }
    } catch {
      // サイレントに失敗
    }
  }, [channelId, leaveHistoryView, queryClient])

  // プロジェクトのチャンネルの、送信済みの通常メッセージだけ画像をギャラリーに追加できる
  const canAddMessageToGallery = React.useCallback(
    (message: { id: string; messageType: MessageType }) =>
      projectId !== null && message.messageType !== 'system' && !message.id.startsWith('optimistic-'),
    [projectId],
  )

  const { fetchStatus: fetchGalleryStatus, addImages: addImagesToGallery } = useMessageGallery()

  const [galleryDialog, setGalleryDialog] = React.useState<{ messageId: string; images: MessageGalleryImage[]; addedFileIds: string[] } | null>(null)

  // 1枚だけ未追加ならそのまま追加し、複数あれば選ぶダイアログを出す（タスク化と同じ流れ）
  // 取得待ちの間に別のメッセージで操作したら、古い取得結果で状態を上書きしない
  const galleryRequestRef = React.useRef(0)
  const handleAddToGallery = React.useCallback(async (messageId: string) => {
    const message = messages.find(m => m.id === messageId)
    if (!message) return
    const images = galleryImagesOf(message.attachments)
    if (images.length === 0) return
    const request = ++galleryRequestRef.current
    const status = await fetchGalleryStatus(messageId)
    if (!status || request !== galleryRequestRef.current) return
    const added = new Set(status.addedFileIds)
    const open = images.filter(image => !added.has(image.fileId))
    if (open.length === 0) {
      toast.success(t('Already in the gallery'))
    } else if (images.length === 1 && open[0]) {
      await addImagesToGallery(messageId, [open[0].fileId])
    } else {
      setGalleryDialog({ messageId, images, addedFileIds: status.addedFileIds })
    }
  }, [messages, fetchGalleryStatus, addImagesToGallery, t])

  // スレッド内の全画像添付をフラットに集約し、ライトボックスで前後に送れるようにする
  const lightboxImages = React.useMemo<(LightboxImage & { attachmentId: string })[]>(() => {
    const imgs: (LightboxImage & { attachmentId: string })[] = []
    for (const m of messages) {
      if (m.blocked) continue
      for (const a of m.attachments) {
        if (isImageMime(a.mimeType)) {
          const canAddToGallery = canAddMessageToGallery(m) && galleryImagesOf([a]).length > 0
          imgs.push({
            attachmentId: a.id, key: a.id, src: `/api/attachments/${a.fileId}`, alt: a.fileName, caption: a.fileName,
            ...(canAddToGallery ? { action: { label: t('Add to the gallery'), icon: 'image' as const, onSelect: () => { void addImagesToGallery(m.id, [a.fileId]) } } } : {}),
          })
        }
      }
    }
    return imgs
  }, [messages, canAddMessageToGallery, addImagesToGallery, t])

  const openLightbox = React.useCallback((attachmentId: string) => {
    setLightboxIndex(prev => {
      const idx = lightboxImages.findIndex(img => img.attachmentId === attachmentId)
      return idx >= 0 ? idx : prev
    })
  }, [lightboxImages])

  const mentionMembers = React.useMemo(() => {
    const others = wsMembers.filter(m => m.userId !== currentUser?.id)
    const channelMemberIds = new Set(chMemberIds.map(m => m.userId))
    if (isPrivate || isDm) {
      return filterMentionCandidates(others, { kind: 'members_only', channelMemberIds })
    }
    // プロジェクトチャンネルは、そのプロジェクトにアクセスできる人だけを候補にする。
    // member 以上は全プロジェクトチャンネルにアクセスできるため候補に残し、
    // guest は参加プロジェクト（project_members）に居る場合のみ候補にする。
    // これによりアクセスできない人へメンション通知が飛ぶのを未然に防ぐ（サーバー側でも防御）。
    if (projectId) {
      const projectMemberIds = new Set(projectMembers.map(m => m.userId))
      return sortMentionCandidatesByProject(
        filterMentionCandidates(others, { kind: 'project', projectMemberIds }),
        projectMemberIds,
      )
    }
    // プロジェクトチャンネル一覧の取得前は、ここがプロジェクトチャンネルかどうか分からない。
    // その間に公開チャンネル扱いにすると、未参加のゲストまで候補に出てしまう
    if (!projectChannelsResolved) return filterMentionCandidates(others, { kind: 'unresolved' })
    return filterMentionCandidates(others, { kind: 'workspace', channelMemberIds })
  }, [chMemberIds, wsMembers, currentUser?.id, isPrivate, isDm, projectId, projectMembers, projectChannelsResolved])

  // 候補の絞り込みに使うデータのうち、このチャンネルで実際に必要なものだけを見る。
  // 取得に失敗したまま候補を出すと、条件付きで出るはずのゲストが黙って消える
  const projectRolesQuery = useProjectRoles()
  const projectRoles = projectRolesQuery.data ?? EMPTY_LIST
  const mentionScopeQueries = [
    wsMembersQuery,
    ...(isPrivate || isDm
      ? [chMembersQuery]
      : [projectChannelsQuery, projectId ? projectMembersQuery : chMembersQuery]),
    // プロジェクトチャンネルでは役割も候補に出すため、取れなければ候補が欠けていることをエラーと再試行で示す
    ...(!isDm && projectId ? [projectRolesQuery] : []),
  ]
  const mentionMembersError = mentionScopeQueries.find(query => query.error)?.error?.message ?? null
  const isRetryingMentionMembers = mentionScopeQueries.some(query => query.error && query.isFetching)
  const retryMentionMembers = () => {
    for (const query of mentionScopeQueries) if (query.error) void query.refetch()
  }

  const { data: profileAttributes = EMPTY_LIST } = useProfileAttributes()

  // tokenId → 現在の表示名。メンションを描画時に最新名へ解決するため
  // （保存本文は名前なしの `<@tokenId>` であり、楽観更新メッセージもこのマップで解決する）
  const mentionNames = React.useMemo(() => {
    const map = new Map<string, string>()
    map.set(ALL_MENTION_ID, ALL_MENTION_LABEL)
    map.set(PROJECT_MEMBERS_MENTION_ID, PROJECT_MEMBERS_MENTION_LABEL)
    for (const attribute of profileAttributes) {
      map.set(attributeMentionTokenId(attribute.id), attribute.name)
    }
    for (const role of projectRoles) map.set(roleMentionTokenId(role.id), role.name)
    for (const m of wsMembers) map.set(m.userId, m.displayName)
    return map
  }, [wsMembers, profileAttributes, projectRoles])
  const emailByUserId = React.useMemo(() => {
    const map = new Map<string, string | null>()
    for (const m of wsMembers) map.set(m.userId, m.email ?? null)
    return map
  }, [wsMembers])

  React.useEffect(() => {
    if (!sendMutation.isError) return
    setSendError(sendMutation.error.message)
    setDraft(pendingDraftRef.current)
  }, [sendMutation.error, sendMutation.isError])

  React.useEffect(() => {
    if (sendMutation.isSuccess) setSendError(null)
  }, [sendMutation.isSuccess])

  // チャンネル切替時にフォーカスをリセット
  React.useEffect(() => { setFocusedMsgIdx(-1) }, [channelId])

  // 上下矢印キーでメッセージ選択（入力欄フォーカス時は無効）
  React.useEffect(() => {
    if (messages.length === 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
      if (e.code !== 'ArrowUp' && e.code !== 'ArrowDown') return
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return
      e.preventDefault()
      setFocusedMsgIdx(prev => {
        if (e.code === 'ArrowDown') return Math.min(prev + 1, messages.length - 1)
        return Math.max(prev - 1, 0)
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [messages.length])

  // フォーカス中のメッセージへスクロール
  React.useEffect(() => {
    if (focusedMsgIdx < 0 || focusedMsgIdx >= messages.length) return
    const msgId = messages[focusedMsgIdx]?.id
    if (!msgId || !scrollRef.current) return
    const el = scrollRef.current.querySelector<HTMLElement>(`[data-message-id="${msgId}"]`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [focusedMsgIdx, messages])

  // フォーカス中のメッセージに対するキーボードアクション
  React.useEffect(() => {
    if (focusedMsgIdx < 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return
      const msg = messages[focusedMsgIdx]
      if (!msg) return
      // 取り込んだ過去ログは本人の投稿でも編集・削除のショートカットを効かせない
      const canModify = msg.senderId === currentUser?.id && !msg.imported
      if (e.key === 'Escape') {
        e.preventDefault()
        setFocusedMsgIdx(-1)
      } else if (e.key === 'e' && canModify) {
        // 編集モードに入る（ChatMessage 側で editMode を起動）
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('cairn:edit-message', { detail: msg.id }))
      } else if (e.key === 'r') {
        // リアクション（絵文字ピッカーを開く）
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('cairn:react-message', { detail: msg.id }))
      } else if ((e.key === 'd' || e.key === 'Delete') && canModify) {
        // 削除（確認ダイアログを開く・自分のメッセージのみ）
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('cairn:delete-message', { detail: msg.id }))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [focusedMsgIdx, messages, currentUser])

  // チャンネル切替時は返信対象・ハイライトをリセットする
  React.useEffect(() => {
    if (previousChannelIdRef.current === channelId) return
    previousChannelIdRef.current = channelId
    setReplyTarget(null)
    setHighlightId(null)
    setJumpMessageId(null)
    setShowLatestMessages(false)
    setInitialPositioned(false)
    setOpenedReadPosition(null)
    lastReadMessageIdRef.current = null
    pendingInitialReadRef.current = false
  }, [channelId])

  // 親（PageChat）からの targetMessage（パーマリンク・ブックマーク・検索）を内部のハイライト状態へ取り込む。
  // 直近100件の外にある古いメッセージの場合は、別の履歴キャッシュから前後ウィンドウを表示する。
  React.useEffect(() => {
    if (!targetMessage) return
    if (!initialUnreadPosition) {
      setHighlightId(targetMessage.id)
      void ensureMessageLoaded(targetMessage.id)
      return
    }
    setShowLatestMessages(false)
    setJumpMessageId(targetMessage.id)
    setHighlightId(targetMessage.id)
  }, [ensureMessageLoaded, initialUnreadPosition, targetMessage])

  // 引用バー（返信先プレビュー）クリックでのジャンプ。targetMessage 同様、
  // 直近100件の外にある古い親メッセージの場合は前後ウィンドウを取得してから表示する
  const jumpToMessage = React.useCallback((messageId: string) => {
    if (!initialUnreadPosition) {
      setHighlightId(messageId)
      void ensureMessageLoaded(messageId)
      return
    }
    setShowLatestMessages(false)
    setJumpMessageId(messageId)
    setHighlightId(messageId)
  }, [ensureMessageLoaded, initialUnreadPosition])

  React.useEffect(() => {
    if (!highlightId || isLoading || !scrollRef.current) return
    const el = scrollRef.current.querySelector<HTMLElement>(`[data-message-id="${highlightId}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.add('message-highlight')
    const t = setTimeout(() => { el.classList.remove('message-highlight'); setHighlightId(null) }, 2000)
    return () => { clearTimeout(t); el.classList.remove('message-highlight') }
  }, [highlightId, isLoading, messages.length])

  const handleReply = React.useCallback((messageId: string) => {
    // 送信中（楽観的更新）のメッセージはまだサーバーに存在しないため返信対象にしない
    if (messageId.startsWith('optimistic-')) return
    const m = messages.find(msg => msg.id === messageId)
    if (!m) return
    setReplyTarget({ id: m.id, senderName: m.senderName, content: m.content, isDeleted: false })
  }, [messages])

  const handleMoveToThread = React.useCallback((messageId: string) => {
    if (!onMoveToThread || messageId.startsWith('optimistic-')) return
    const m = messages.find(msg => msg.id === messageId)
    if (m) onMoveToThread({ id: m.id, content: m.content, createdAt: m.createdAt })
  }, [messages, onMoveToThread])

  const moveSelectionToggle = moveSelection?.onToggle
  const handleToggleMoveSelection = React.useCallback((messageId: string) => {
    if (!moveSelectionToggle || messageId.startsWith('optimistic-')) return
    const m = messages.find(msg => msg.id === messageId)
    if (m) moveSelectionToggle({ id: m.id, content: m.content, createdAt: m.createdAt })
  }, [messages, moveSelectionToggle])

  // ジャンプ先が履歴ウィンドウにも無かった場合は、別チャンネルへ移されていないか親に確かめてもらう
  const unavailableJumpId = historyUnavailable ? requestedMessageId : null
  const onMessageNotInChannelRef = React.useRef(onMessageNotInChannel)
  onMessageNotInChannelRef.current = onMessageNotInChannel
  React.useEffect(() => {
    if (unavailableJumpId) onMessageNotInChannelRef.current?.(unavailableJumpId)
  }, [unavailableJumpId])

  const handleBookmark = React.useCallback((messageId: string) => {
    if (messageId.startsWith('optimistic-')) return
    leaveHistoryView()
    bookmarkMutation.mutate(messageId)
  }, [bookmarkMutation, leaveHistoryView])

  const [taskDialog, setTaskDialog] = React.useState<{ messageId: string; candidates: MessageTaskCandidateDto[] } | null>(null)

  const createTasks = React.useCallback(async (messageId: string, items: MessageTaskSubmitItem[]) => {
    const ok = await makeTasksFromMessage(messageId, items, t)
    if (ok) {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
      // タスク化済みの印（linkedTasks）を出すためメッセージも取り直す
      void queryClient.invalidateQueries({ queryKey: chatQueryKeys.messages(channelId) })
    }
    return ok
  }, [channelId, queryClient, t])

  const handleMakeTask = React.useCallback(async (messageId: string) => {
    if (messageId.startsWith('optimistic-')) return
    const candidates = await fetchMessageTaskCandidates(messageId, t)
    if (!candidates) return
    const open = candidates.filter(candidate => !candidate.taskId)
    if (candidates.length === 0) {
      toast.error(t('This message has no text to make a task from'))
    } else if (open.length === 0) {
      toast.success(t('All lines of this message are already tasks'))
    } else if (candidates.length === 1 && open[0]) {
      await createTasks(messageId, [{ line: open[0].line, title: open[0].title }])
    } else {
      setTaskDialog({ messageId, candidates })
    }
  }, [createTasks, t])

  // リアクション・編集・削除のハンドラも安定参照にする。インラインの矢印関数だと毎レンダーで
  // 関数の同一性が変わり React.memo(ChatMessage) が無効化され、全メッセージが再パースされる
  const reactMutateAsync = reactMutation.mutateAsync
  const currentUserId = currentUser?.id
  // 「最近使ったリアクション」への記録を押した順に直列化する。mutate の呼び出しごとの onSuccess は、
  // 前の送信中に次を押すと前の分が呼ばれないため、各リクエストの Promise を待って記録する
  const reactionHistoryQueue = React.useRef(Promise.resolve())
  // カードの操作が古い版として断られたら、そのメッセージだけを取り直す。Realtime の通知を取りこぼしていても、
  // 次の押下は最新のカードで送れるようにする。一覧や未読位置を invalidate しないのは、上へ読み込んだ古いページが消えたり、
  // 初期位置の決定待ちに戻ってタイムライン全体が読み込み表示になったりして、カードと残したいエラーが外れるため
  const refreshChannelMessage = useRefreshChannelMessage(channelId)
  // 取り直しの失敗はカードの下にエラーとして出す（postCardAction が card_refresh_failed にする）。押し直せば再び取り直す
  const handleCardStale = React.useCallback((messageId: string) => refreshChannelMessage(messageId), [refreshChannelMessage])
  const handleReact = React.useCallback((messageId: string, emoji: string) => {
    leaveHistoryView()
    const request = reactMutateAsync({ messageId, emoji })
    reactionHistoryQueue.current = reactionHistoryQueue.current.then(() => request.then(
      ({ added }) => {
        // 付けたときだけ記録する（外したときは記録しない）
        if (!added || !currentUserId) return
        try {
          recordReactionHistory(currentUserId, emoji)
        } catch {
          toast.error(t('Could not save recent reactions'))
        }
      },
      // 送信の失敗は useToggleMessageReaction の onError で表示を戻している
      () => {},
    ))
  }, [currentUserId, leaveHistoryView, reactMutateAsync, t])

  const editMutate = editMutation.mutate
  const handleEdit = React.useCallback((messageId: string, content: string) => {
    leaveHistoryView()
    editMutate({ messageId, content })
  }, [editMutate, leaveHistoryView])

  const deleteMutate = deleteMutation.mutate
  const handleDelete = React.useCallback((messageId: string) => {
    leaveHistoryView()
    deleteMutate(messageId)
  }, [deleteMutate, leaveHistoryView])

  const handleCopyLink = React.useCallback((messageId: string) => {
    if (!channelId) return
    const url = `${window.location.origin}/chats/${channelId}?m=${messageId}`
    void copyMessageLink(url, t)
  }, [channelId, t])

  const uploadFile = async (picked: File): Promise<PendingAttachment | null> => {
    if (!channelId) return null
    const uploadChannelId = channelId
    const uploadScope = uploadScopeRef.current
    let file = picked
    // iPhone の写真（HEIC）は Safari 以外で表示できず、添付バケットも受け付けないため JPEG にして送る
    if (isHeicLike(picked)) {
      try {
        file = await convertHeicToJpeg(picked)
      } catch (error) {
        console.error('[ChatThread] HEIC の変換に失敗:', error)
        if (uploadScopeRef.current !== uploadScope) return null
        setSendError(t('Could not convert the HEIC image. Convert it to JPEG and upload again.'))
        return null
      }
    }
    try {
      const data = await uploadAttachment(uploadChannelId, file, {
        onProgress: (sent, total) => {
          if (uploadScopeRef.current === uploadScope && total > 0) setUploadProgress(Math.floor((sent / total) * 100))
        },
      })
      const previewUrl = URL.createObjectURL(file)
      return { ...data, previewUrl }
    } catch (error) {
      if (uploadScopeRef.current !== uploadScope) return null
      const uploadError = error instanceof AttachmentUploadError ? error : null
      const retryFinalize = uploadError?.retryFinalize
      if (retryFinalize) {
        setFinalizeRetries(current => [...current, {
          id: `finalize-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          channelId: uploadChannelId,
          file,
          error: uploadError?.serverMessage ?? t('Could not upload the file'),
          retryFinalize,
        }])
        return null
      }
      const failure = error instanceof AttachmentUploadError ? error.failure : null
      setSendError(
        failure === 'unsupported_type'
          ? t('Unsupported file type (image, video, PDF, Word, Excel, PowerPoint, CSV, or text)')
          : failure === 'unknown_type'
            ? t('Unknown file type. Add an extension and upload again.')
            : ((error instanceof AttachmentUploadError ? error.serverMessage : undefined) ?? t('Could not upload the file')),
      )
      return null
    }
  }

  const handleFilesSelect = async (files: File[]) => {
    if (!channelId || files.length === 0) return
    const uploadScope = uploadScopeRef.current
    setIsUploading(true)
    try {
      const results = await Promise.all(files.map(uploadFile))
      if (uploadScopeRef.current !== uploadScope) return
      const successful = results.filter((r): r is PendingAttachment => r !== null)
      if (successful.length > 0) setPendingAttachments(prev => [...prev, ...successful])
    } finally {
      if (uploadScopeRef.current === uploadScope) {
        setIsUploading(false)
        setUploadProgress(null)
      }
    }
  }

  // メッセージ一覧エリアへのドラッグ&ドロップ
  const [isListDragOver, setIsListDragOver] = React.useState(false)
  const listDragCounterRef = React.useRef(0)
  const hasFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')

  const handleListDragEnter = (e: React.DragEvent) => {
    if (!hasFileDrag(e)) return
    e.preventDefault()
    listDragCounterRef.current += 1
    setIsListDragOver(true)
  }
  const handleListDragOver = (e: React.DragEvent) => {
    if (!hasFileDrag(e)) return
    e.preventDefault()
  }
  const handleListDragLeave = (e: React.DragEvent) => {
    if (!hasFileDrag(e)) return
    e.preventDefault()
    listDragCounterRef.current = Math.max(0, listDragCounterRef.current - 1)
    if (listDragCounterRef.current === 0) setIsListDragOver(false)
  }
  const handleListDrop = (e: React.DragEvent) => {
    if (!hasFileDrag(e)) return
    e.preventDefault()
    listDragCounterRef.current = 0
    setIsListDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) void handleFilesSelect(files)
  }

  const handleRemoveAttachment = (fileId: string) => {
    setPendingAttachments(prev => {
      const removed = prev.find(a => a.fileId === fileId)
      if (removed) URL.revokeObjectURL(removed.previewUrl)
      return prev.filter(a => a.fileId !== fileId)
    })
  }

  const handleRetryFinalize = async (id: string) => {
    const pending = finalizeRetries.find(item => item.id === id)
    const retryChannelId = channelId
    const retryScope = uploadScopeRef.current
    if (!pending || !retryChannelId || pending.channelId !== retryChannelId) return
    setFinalizeRetries(current => current.map(item => item.id === id ? { ...item, isRetrying: true } : item))
    try {
      const data = await pending.retryFinalize()
      if (uploadScopeRef.current !== retryScope) return
      const previewUrl = URL.createObjectURL(pending.file)
      setPendingAttachments(current => [...current, { ...data, previewUrl }])
      setFinalizeRetries(current => current.filter(item => item.id !== id))
    } catch (error) {
      if (uploadScopeRef.current !== retryScope) return
      const retryFinalize = error instanceof AttachmentUploadError ? error.retryFinalize : undefined
      const errorMessage = error instanceof AttachmentUploadError
        ? error.serverMessage ?? t('Could not upload the file')
        : t('Could not upload the file')
      setFinalizeRetries(current => current.map(item => item.id === id ? {
        ...item,
        error: errorMessage,
        ...(retryFinalize ? { retryFinalize } : {}),
        isRetrying: false,
      } : item))
    }
  }

  const handleRemoveFinalizeRetry = (id: string) => {
    setFinalizeRetries(current => current.filter(item => item.id !== id))
  }

  // Google Docs URL を検出してファイルタブ・チャンネルファイル一覧に自動登録する。
  // 完了を待たずにメッセージを送信すると、メッセージ挿入の Realtime broadcast が
  // リンクの files レコード挿入より先に飛び、他クライアントの channel-files invalidate が
  // 早すぎて新着リンクを取りこぼすことがあるため、呼び出し側で完了を待つ
  const registerGoogleDocsLinks = async (text: string): Promise<void> => {
    if (!channelId) return
    const urls = extractGoogleDocsUrls(text)
    if (urls.length === 0) return
    await Promise.allSettled(urls.map(url =>
      fetchWithAuth('/api/external-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, channelId }),
      }).then(() => {
        void queryClient.invalidateQueries({ queryKey: ['project-files'] })
        void queryClient.invalidateQueries({ queryKey: ['channel-files', channelId] })
      }),
    ))
  }

  const send = () => {
    const rawText = draft.trim()
    if ((!rawText && pendingAttachments.length === 0) || !channelId) return
    const text = transformContent(rawText)
    mentionInsertionsRef.current = []

    pendingDraftRef.current = text
    setSendError(null)
    setDraft('')
    if (channelId) localStorage.removeItem(chatDraftKey(channelId))

    const optimisticAttachments: AttachmentDto[] = pendingAttachments.map((a, i) => ({
      id: `optimistic-${a.fileId}`,
      fileId: a.fileId,
      fileName: a.fileName,
      mimeType: a.mimeType,
      fileSize: a.fileSize,
      displayOrder: i,
    }))

    pendingAttachments.forEach(a => URL.revokeObjectURL(a.previewUrl))
    setPendingAttachments([])

    const replyTo = replyTarget
    setReplyTarget(null)

    const postMessage = () => {
      leaveHistoryView()
      sendMutation.mutate({
        content: text,
        attachmentFileIds: optimisticAttachments.map(a => a.fileId),
        optimisticAttachments,
        ...(replyTo ? { parentMessageId: replyTo.id, optimisticReplyTo: replyTo } : {}),
      })
    }

    // 入力欄のクリア等は即座に反映しつつ、Google Docs リンクを含む場合のみ
    // 登録完了を待ってからメッセージを送信する
    if (text) {
      void registerGoogleDocsLinks(text).finally(postMessage)
    } else {
      postMessage()
    }
  }

  const placeholder: React.ReactNode = channelName ? (
    <>
      <Icon name={isPrivate ? 'lock' : 'hash'} size={isPrivate ? 12 : 13} color="var(--text-4)" strokeWidth={2} />
      <span>{t('Message {name}', { name: channelName })}</span>
    </>
  ) : (
    t('Write a message...')
  )

  const handleTextFileCreated = (file: File) => {
    setShowTextFileDialog(false)
    void handleFilesSelect([file])
  }

  return (
    <div
      style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, position: 'relative' }}
      onDragEnter={handleListDragEnter}
      onDragOver={handleListDragOver}
      onDragLeave={handleListDragLeave}
      onDrop={handleListDrop}
    >
      {galleryDialog && (
        <MessageGalleryDialog
          key={galleryDialog.messageId}
          images={galleryDialog.images}
          addedFileIds={galleryDialog.addedFileIds}
          onSubmit={fileIds => addImagesToGallery(galleryDialog.messageId, fileIds)}
          onClose={() => setGalleryDialog(null)}
        />
      )}
      {taskDialog && (
        <MessageTaskDialog
          candidates={taskDialog.candidates}
          onSubmit={items => createTasks(taskDialog.messageId, items)}
          onClose={() => setTaskDialog(null)}
        />
      )}
      {showTextFileDialog && (
        <CreateTextFileDialog
          onClose={() => setShowTextFileDialog(false)}
          onCreated={handleTextFileCreated}
        />
      )}
      {isListDragOver && (
        <div style={{ position: 'absolute', inset: 8, zIndex: 50, borderRadius: 12, background: 'var(--accent-soft)', border: '2px dashed var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
          <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--accent)' }}>{t('Drop files to upload')}</span>
        </div>
      )}
      <div ref={scrollRef} onScroll={handleMessageScroll} style={{ flex: 1, overflow: 'auto', padding: compact ? '8px 0 16px' : '16px 0' }}>
        {isLoading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40, color: 'var(--text-4)', fontSize: 'var(--fs-md)' }}>{t('Loading…')}</div>
        ) : isAccessDenied ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '48px 24px', textAlign: 'center' }}>
            <Icon name="lock" size={24} />
            <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, color: 'var(--text)' }}>{t('This channel cannot be viewed')}</div>
            <div style={{ fontSize: 'var(--fs-md)', color: 'var(--text-3)', maxWidth: 320, lineHeight: 1.6 }}>
              {t('You are not in this project, so this chat cannot be opened. Ask a workspace admin to invite you.')}
            </div>
          </div>
        ) : isError ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40, color: 'var(--red-text)', fontSize: 'var(--fs-md)' }}>{t('Could not load messages')}</div>
        ) : timeline.length === 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40, color: 'var(--text-4)', fontSize: 'var(--fs-md)' }}>{t('No messages yet. Send the first one.')}</div>
        ) : (
          <>
          {isLoadingOlder && (
            <div style={{ display: 'flex', justifyContent: 'center', padding: '4px 16px 10px', color: 'var(--text-3)', fontSize: 'var(--fs-sm)' }}>{t('Loading older messages...')}</div>
          )}
          {loadOlderError && (
            <div role="alert" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, padding: '4px 16px 10px', color: 'var(--red-text)', fontSize: 'var(--fs-sm)' }}>
              {t('Could not load older messages.')}
              <button type="button" onClick={handleMessageScroll} className="btn btn-ghost" style={{ height: 26, padding: '0 8px', fontSize: 'var(--fs-sm)' }}>{t('Retry')}</button>
            </div>
          )}
          {timeline.map(item => item.kind === 'nudge' ? (
            <AiNudgeCard
              key={`nudge:${item.nudge.id}`}
              nudge={item.nudge}
              feedbackPending={nudgeFeedback.isPending}
              completing={completingNudgeId === item.nudge.id}
              onFeedback={feedback => handleNudgeFeedback(item.nudge.id, feedback)}
              onComplete={() => void handleCompleteNudgeTask(item.nudge)}
            />
          ) : (
            <React.Fragment key={item.message.id}>
            {item.message.id === readPosition?.firstUnreadMessageId && <UnreadDivider />}
            <ChatMessage
              messageId={item.message.id}
              messageType={item.message.messageType}
              senderId={item.message.senderId}
              currentUserId={currentUser?.id}
              senderName={item.message.senderName}
              senderAvatarUrl={item.message.senderAvatarUrl}
              senderEmail={emailByUserId.get(item.message.senderId) ?? null}
              senderProfileAttributes={item.message.senderProfileAttributes ?? []}
              senderProjectRole={item.message.senderProjectRole ?? null}
              senderProjectRoleName={item.message.senderProjectRoleName ?? null}
              senderProjectRoleColor={item.message.senderProjectRoleColor ?? null}
              senderProjectRoleLegacy={item.message.senderProjectRoleLegacy ?? null}
              createdAt={item.message.createdAt}
              isEdited={item.message.isEdited}
              content={item.message.content}
              reactions={item.message.reactions}
              attachments={item.message.attachments}
              replyTo={item.message.replyTo}
              bookmarked={item.message.bookmarked}
              linkedTasksKey={encodeLinkedTasksKey(item.message.linkedTasks)}
              blocked={item.message.blocked}
              blocks={item.message.blocks}
              blocksRevision={item.message.blocksRevision}
              cardMentionNames={item.message.mentionNames}
              senderApp={item.message.senderApp}
              imported={item.message.imported}
              onCardStale={handleCardStale}
              onReact={handleReact}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onCheckboxToggle={handleCheckboxToggle}
              onReply={handleReply}
              onBookmark={handleBookmark}
              onMakeTask={handleMakeTask}
              {...(!moveSelection && canAddMessageToGallery(item.message) ? { onAddToGallery: handleAddToGallery } : {})}
              onJumpToMessage={jumpToMessage}
              onCopyLink={handleCopyLink}
              onImageClick={openLightbox}
              onBlock={blockChatUser}
              {...(onMoveToThread && item.message.messageType !== 'system' ? { onMoveToThread: handleMoveToThread } : {})}
              {...(onOpenMember && !moveSelection && !item.message.senderApp && item.message.messageType !== 'system' && emailByUserId.has(item.message.senderId)
                ? { onOpenSender: onOpenMember }
                : {})}
              {...(moveSelection && item.message.messageType !== 'system'
                ? { selection: { selected: moveSelection.selectedIds.has(item.message.id), onToggle: handleToggleMoveSelection } }
                : {})}
              focused={item.messageIndex === focusedMsgIdx}
              mentionNames={mentionNames}
              {...(compact ? { compact: true } : {})}
              {...(isMobile ? { isMobile: true } : {})}
              {...(showReactionNames ? { showReactionNames: true } : {})}
              {...(readOnly ? { readOnly: true } : {})}
            />
            </React.Fragment>
          ))}
          </>
        )}
        {!isLoading && !isError && initialMessageQuery.isLoadingError && (
          <div role="alert" style={{ margin: '8px 16px', color: 'var(--red-text)', fontSize: 'var(--fs-sm)' }}>
            {t('Could not load the unread position.')}
          </div>
        )}
        {(nudgesError || nudgeActionError) && (
          <div role="alert" style={{ margin: '8px 16px', color: 'var(--red-text)', fontSize: 'var(--fs-sm)' }}>
            {nudgeActionError ?? t('Could not load nudges')}
          </div>
        )}
      </div>
      {(isHistoryView || showScrollToLatest) && !isAccessDenied && (
        <div className="chat-scroll-to-latest-anchor">
          <button
            type="button"
            className="chat-scroll-to-latest"
            onClick={handleScrollToLatest}
            aria-label={t('Go to the latest message')}
            title={t('Go to the latest message')}
          >
            <Icon name="arrowDown" size={20} strokeWidth={1.8}/>
          </button>
        </div>
      )}
      {!isAccessDenied && moveSelection && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 16px', borderTop: '1px solid var(--divider)', background: 'var(--card-2)', flexShrink: 0 }}>
          <span style={{ fontSize: 'var(--fs-md)', color: 'var(--text-2)' }}>{t('{count} selected', { count: moveSelection.selectedIds.size })}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={moveSelection.onCancel}>{t('Cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={moveSelection.selectedIds.size === 0} onClick={moveSelection.onConfirm}>{t('Move to thread')}</button>
          </div>
        </div>
      )}
      {!isAccessDenied && !moveSelection && readOnly && (
        <div role="note" style={{ padding: '12px 16px', borderTop: '1px solid var(--divider)', background: 'var(--card-2)', color: 'var(--text-3)', fontSize: 'var(--fs-md)', flexShrink: 0 }}>
          {t('You have view-only access, so you cannot post or react.')}
        </div>
      )}
      {!isAccessDenied && !moveSelection && !readOnly && (
      <ChatInputBar
        placeholder={placeholder}
        draft={draft}
        setDraft={setDraft}
        send={send}
        isPending={sendMutation.isPending}
        sendError={sendError}
        setSendError={setSendError}
        isComposing={isComposing}
        setIsComposing={setIsComposing}
        pendingAttachments={pendingAttachments}
        finalizeRetries={finalizeRetries}
        onRetryFinalize={(id) => void handleRetryFinalize(id)}
        onRemoveFinalizeRetry={handleRemoveFinalizeRetry}
        onFilesSelect={handleFilesSelect}
        onRemoveAttachment={handleRemoveAttachment}
        isUploading={isUploading}
        uploadProgress={uploadProgress}
        mentionMembers={mentionMembers}
        mentionMembersError={mentionMembersError}
        onRetryMentionMembers={retryMentionMembers}
        isRetryingMentionMembers={isRetryingMentionMembers}
        mentionAttributes={isDm ? [] : profileAttributes}
        mentionRoles={!isDm && projectId ? projectRoles : []}
        includeAllMention={!isDm}
        includeProjectMembersMention={!isDm && !!projectId}
        mentionNames={mentionNames}
        onMentionInserted={onMentionInserted}
        onCreateTextFile={() => setShowTextFileDialog(true)}
        {...(!isDm && channelId ? { appEntryButtons: <AppEntryButtons channelId={channelId} onError={setSendError} {...(compact ? { compact: true } : {})} {...(isMobile ? { iconOnly: true } : {})} /> } : {})}
        replyTarget={replyTarget}
        onCancelReply={() => setReplyTarget(null)}
        {...(compact ? { compact: true } : {})}
        {...(isMobile ? { isMobile: true } : {})}
      />
      )}
      {lightboxIndex !== null && lightboxImages.length > 0 && (
        <ImageLightbox
          images={lightboxImages}
          index={Math.min(lightboxIndex, lightboxImages.length - 1)}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </div>
  )
}
