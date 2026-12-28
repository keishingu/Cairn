import { useId } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AttachmentDto,
  MessageType,
  MoveToThreadBody,
  MoveToThreadResult,
  ProfileAttributeDto,
  ProjectMemberRole,
} from '@cairn/shared'
import { apiFetch } from '../lib/api-fetch'
import { invalidateChannelListQueries } from '../lib/channel-list-queries'
import { mergeChatMessages, nextMessagePageCursor } from '../lib/mobile-chat-state'
import { fetchWithOfflineCache } from '../lib/offline-cache-store'
import { useT } from '../components/locale-provider'

export interface MessageDto {
  id: string
  content: string
  messageType: MessageType
  senderId: string
  senderName: string
  senderAvatarUrl: string | null
  senderProfileAttributes?: ProfileAttributeDto[]
  senderProjectRole?: ProjectMemberRole | null
  senderProjectRoleName?: string | null
  senderProjectRoleColor?: string | null
  senderProjectRoleLegacy?: ProjectMemberRole | null
  createdAt: string
  isEdited: boolean
  reactions: { emoji: string; count: number; mine: boolean; userNames: string[] }[]
  attachments: AttachmentDto[]
  parentMessageId: string | null
  replyTo: { id: string; senderName: string; content: string; isDeleted: boolean } | null
  bookmarked: boolean
  linkedTasks: { id: string; title: string; status: 'todo' | 'in_progress' | 'done'; lineIndex: number | null }[]
  blocked?: boolean
  /** messageType が blocks のときのカード本体（サーバーがボタンの value を落としたもの）。それ以外は null */
  blocks?: unknown[] | null
  /** カードの版（サーバーが計算したもの）。押下時に送り返す */
  blocksRevision?: string | null
  /** カード内のメンションの userId → 表示名（非活性のメンバーも含む、サーバーで解決したもの）。blocks のメッセージだけ */
  mentionNames?: Record<string, string>
  /** アプリ（Bot）の発言なら、そのアプリ。人間の発言なら null */
  /** firstParty はファーストパーティのアプリ（名前を表示言語に翻訳して出す） */
  senderApp?: { name: string; firstParty?: boolean; iconUrl: string | null; uninstalled: boolean } | null
  /** 外部チャットから取り込んだ過去ログ。編集・削除できない（docs/import-design.md） */
  imported?: boolean
}

// サーバーが read 時に `<@id|表示名>` へ解決済みのため最新名を表示できる。
// 名前なしの canonical 形式 `<@id>` が来た場合も素のトークンを見せないようにする。
export function parseMentions(content: string, t: (message: string, values?: Record<string, string | number>) => string = (message) => message): string {
  return content.replace(/<@([^|>\s]+)(?:\|([^>\n]+))?>/g, (_full, id: string, name?: string) => {
    if (name) return `@${name}`
    if (id === 'all') return '@all'
    if (id === 'project_members') return '@project_members'
    if (id.startsWith('attr:')) return t('@Attribute')
    return t('@Member')
  })
}

// status を保持し、403（アクセス権なし）を通常の取得失敗と区別して
// 専用の案内を出すために使う（AGENTS.md: フロントは生の 401/403 を出さない）
export class ChannelMessagesError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ChannelMessagesError'
    this.status = status
  }
}

export class MessageSendError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'MessageSendError'
    this.status = status
  }
}

// 401/403 は生のステータスコードを出さず、意味の分かる文言に変換する
function friendlyMessageErrorText(status: number, fallback: string, forbiddenText: string, t: (message: string, values?: Record<string, string | number>) => string = (message) => message): string {
  if (status === 401) return t('Your session has expired. Please sign in again.')
  if (status === 403) return forbiddenText
  return `${fallback} (${status})`
}

interface MessagePage {
  messages: MessageDto[]
  hasMore: boolean
}

async function fetchMessagePage(
  channelId: string,
  before: string | null,
  t: (message: string, values?: Record<string, string | number>) => string,
): Promise<MessagePage> {
  const suffix = before ? `?before=${encodeURIComponent(before)}` : ''
  const res = await apiFetch(`/api/channels/${channelId}/messages${suffix}`)
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    throw new ChannelMessagesError(
      data.error ?? t('Could not load messages ({status})', { status: res.status }),
      res.status,
    )
  }
  return {
    messages: (await res.json()) as MessageDto[],
    hasMore: res.headers.get('X-Cairn-Has-More') === 'true',
  }
}

export function useMessages(channelId: string | null) {
  const t = useT()
  return useInfiniteQuery({
    queryKey: ['messages', channelId],
    // 端末に残すのは直近の分だけなので、先頭ページの取得結果で書き換える
    queryFn: ({ pageParam }) =>
      pageParam === null
        ? fetchWithOfflineCache(
            { type: 'messages', channelId: channelId! },
            () => fetchMessagePage(channelId!, null, t),
            (page) => page.messages,
          )
        : fetchMessagePage(channelId!, pageParam, t),
    initialPageParam: null as string | null,
    getNextPageParam: nextMessagePageCursor,
    select: (data) => mergeChatMessages(...data.pages.map((page) => page.messages)),
    enabled: !!channelId,
    // 新着・編集・削除・リアクションは RealtimeProvider が invalidate するためポーリングしない。
    // スレッドを開くたびに未読化判定の基準を最新化する。
    // staleTime 内のキャッシュに任せると、直近の新着を取得しないまま既読化してしまう
    refetchOnMount: 'always',
  })
}

/** リンク・通知の飛び先が直近のページの外にあるとき、その前後を中心にしたページを取得する（Web の `?around=` と同じ） */
async function fetchMessagePageAround(
  channelId: string,
  messageId: string,
  t: (message: string, values?: Record<string, string | number>) => string,
): Promise<MessagePage> {
  const res = await apiFetch(
    `/api/channels/${channelId}/messages?around=${encodeURIComponent(messageId)}`,
  )
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    throw new ChannelMessagesError(
      data.error ?? t('Could not load messages ({status})', { status: res.status }),
      res.status,
    )
  }
  const messages = (await res.json()) as MessageDto[]
  // around の応答は古い側の続きの有無を返さない。続きは before で取りに行き、そのページの応答で確定させる
  return { messages, hasMore: messages.length > 0 }
}

/**
 * 飛び先のメッセージの前後を、直近のメッセージとは別のキャッシュで持つ（Web の履歴表示と同じ）。
 * 直近のページに混ぜると間の欠けたタイムラインになるため。
 * キーは ['messages', channelId] の下に置き、Realtime や送信後の invalidate で一緒に更新されるようにする。
 */
export function useMessageHistory(channelId: string | null, messageId: string | null) {
  const t = useT()
  return useInfiniteQuery({
    queryKey: ['messages', channelId, 'history', messageId],
    queryFn: ({ pageParam }) =>
      pageParam === null
        ? fetchMessagePageAround(channelId!, messageId!, t)
        : fetchMessagePage(channelId!, pageParam, t),
    initialPageParam: null as string | null,
    getNextPageParam: nextMessagePageCursor,
    select: (data) => mergeChatMessages(...data.pages.map((page) => page.messages)),
    enabled: !!channelId && !!messageId,
  })
}

export function useSendMessage(channelId: string) {
  const t = useT()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      content: string
      clientMessageId?: string
      parentMessageId?: string
      attachmentFileIds?: string[]
    }) => {
      const res = await apiFetch(`/api/channels/${channelId}/messages`, {
        method: 'POST',
        body: JSON.stringify(input),
      })
      if (!res.ok)
        throw new MessageSendError(
          friendlyMessageErrorText(
            res.status,
            t('Could not send the message'),
            t('You do not have permission to send to this channel.'),
            t,
          ),
          res.status,
        )
      return res.json() as Promise<MessageDto>
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['messages', channelId] })
      // メッセージ自体は送信済みのため、既読化の副作用が失敗しても送信失敗として扱わない
      try {
        const res = await apiFetch(`/api/channels/${channelId}/read`, { method: 'POST' })
        if (!res.ok) throw new Error(t('Could not mark as read ({status})', { status: res.status }))
      } catch (err) {
        console.error('[useSendMessage] 送信後の既読化に失敗:', err)
      }
      await invalidateChannelListQueries(qc)
    },
  })
}

export function useEditMessage(channelId: string) {
  const t = useT()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ messageId, content }: { messageId: string; content: string }) => {
      const res = await apiFetch(`/api/messages/${messageId}`, {
        method: 'PATCH',
        body: JSON.stringify({ content }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(
          data.error ??
            friendlyMessageErrorText(
              res.status,
              t('Could not edit the message'),
              t('You can only edit your own messages.'),
              t,
            ),
        )
      }
      return res.json() as Promise<{ id: string; content: string }>
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['messages', channelId] })
    },
  })
}

export function useDeleteMessage(channelId: string) {
  const t = useT()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (messageId: string) => {
      const res = await apiFetch(`/api/messages/${messageId}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(
          data.error ??
            friendlyMessageErrorText(
              res.status,
              t('Could not delete the message'),
              t('You can only delete your own messages.'),
              t,
            ),
        )
      }
      return messageId
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['messages', channelId] })
    },
  })
}

export function useToggleMessageBookmark(channelId: string) {
  const t = useT()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (messageId: string) => {
      const res = await apiFetch(`/api/messages/${messageId}/bookmark`, { method: 'POST' })
      if (!res.ok)
        throw new Error(
          friendlyMessageErrorText(
            res.status,
            t('Could not update the bookmark'),
            t('You cannot bookmark this message.'),
            t,
          ),
        )
      const result = (await res.json()) as { bookmarked: boolean }
      return { messageId, bookmarked: result.bookmarked }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['messages', channelId] })
      void qc.invalidateQueries({ queryKey: ['bookmarks'] })
    },
  })
}

/**
 * 「ここから未読」の線を直前に出すメッセージ。既読化すると失われるため、必ず既読化より先に取得する。
 * 開いた時点の位置を表示中は固定し、開き直したら取り直すよう、画面ごとに別のキャッシュで持つ。
 */
export function useFirstUnreadMessage(channelId: string | null) {
  const t = useT()
  const screenId = useId()
  return useQuery({
    queryKey: ['channel-first-unread', channelId, screenId],
    queryFn: async () => {
      const res = await apiFetch(`/api/channels/${channelId}/read`)
      if (!res.ok) throw new Error(t('Could not load the unread position.'))
      return (await res.json()) as { firstUnreadMessageId: string | null }
    },
    enabled: !!channelId,
    staleTime: Infinity,
    gcTime: 0,
  })
}

export function useMarkChannelRead(channelId: string) {
  const t = useT()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`/api/channels/${channelId}/read`, { method: 'POST' })
      if (!res.ok) throw new Error(t('Could not mark as read ({status})', { status: res.status }))
    },
    onSuccess: () => invalidateChannelListQueries(qc),
  })
}

/** 親チャンネルのメッセージをスレッドへ切り出す。元・移動先のメッセージと一覧を取り直す（Realtime も同じ範囲を無効化する）。 */
export function useMoveMessagesToThread(channelId: string) {
  const t = useT()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: MoveToThreadBody) => {
      const res = await apiFetch(`/api/channels/${channelId}/move-to-thread`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(
          data.error ??
            friendlyMessageErrorText(
              res.status,
              t('Could not move the messages to a thread'),
              t('You do not have permission to move messages in this channel.'),
              t,
            ),
        )
      }
      return (await res.json()) as MoveToThreadResult
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['messages'] }),
        qc.invalidateQueries({ queryKey: ['tasks'] }),
        qc.invalidateQueries({ queryKey: ['notifications'] }),
        invalidateChannelListQueries(qc),
      ])
    },
  })
}

export function useToggleMessageReaction(channelId: string) {
  const t = useT()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ messageId, emoji }: { messageId: string; emoji: string }) => {
      const res = await apiFetch(`/api/messages/${messageId}/reactions`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      })
      if (!res.ok)
        throw new Error(
          friendlyMessageErrorText(
            res.status,
            t('Could not update the reaction'),
            t('You cannot change reactions on this message.'),
            t,
          ),
        )
      return res.json() as Promise<{ added: boolean; emoji: string; count: number }>
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['messages', channelId] })
    },
  })
}
