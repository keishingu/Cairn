// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

// AIアシスタントの会話の一覧・会話の中身・新しい会話の作成。
// 取得に失敗したら、エラーの中身を会話として扱ったり、黙って最初の画面に戻したりせず、エラーとして返す

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { AiChatModel } from '@cairn/shared'
import type { ConversationDto } from '@/app/api/ai/conversations/route'
import type { ChatGenerationState } from '@/lib/ai/chat-generation'
import type { MessageDto } from '@/app/api/ai/conversations/[id]/messages/route'
import { useT } from '@/components/locale-provider'
import { fetchWithAuth } from '@/lib/fetch-with-auth'
import { toast } from '@/lib/toast'

// 認証（getAuthContext）が返す内部の文言。利用者向けではないため、そのまま出さずに訳した文言に置き換える
const AUTH_CONTEXT_ERRORS = new Set(['Unauthorized', 'No workspace found', 'OAuth token does not have the required scope'])

/**
 * レスポンスを読む。失敗したときは、利用者に見せられる理由のエラーにする。
 * - 401: ログインが切れた
 * - 403 で認証の内部の文言: このワークスペースを使えない（権限を説明する日本語の 403 はそのまま出す）
 * - その他の 4xx: サーバーが返す利用者向けの理由
 * - 5xx: 内部のエラー（英語）なので決まった文言
 */
async function readJson<T>(res: Response, fallback: string, t: ReturnType<typeof useT>): Promise<T> {
  if (!res.ok) {
    if (res.status === 401) throw new Error(t('Your session has expired. Please sign in again.'))
    const body = res.status < 500 ? ((await res.json().catch(() => null)) as { error?: unknown } | null) : null
    const message = typeof body?.error === 'string' ? body.error : null
    if (res.status === 403 && (!message || AUTH_CONTEXT_ERRORS.has(message))) {
      throw new Error(t('You cannot use this workspace. Check that you are still a member.'))
    }
    throw new Error(message && !AUTH_CONTEXT_ERRORS.has(message) ? message : fallback)
  }
  return (await res.json()) as T
}

export function useAiConversations() {
  const t = useT()
  return useQuery<ConversationDto[]>({
    queryKey: ['ai-conversations'],
    queryFn: async () => readJson(await fetchWithAuth('/api/ai/conversations'), t('Could not load conversations'), t),
  })
}

export function useAiConversationMessages(conversationId: string | null) {
  const t = useT()
  return useQuery<MessageDto[]>({
    queryKey: ['ai-messages', conversationId],
    queryFn: async () => readJson(await fetchWithAuth(`/api/ai/conversations/${conversationId}/messages`), t('Could not load the conversation'), t),
    enabled: !!conversationId,
  })
}

// 送った直後に通信が切れると、サーバーが生成の開始を記録する前に確かめることがある。無いと決める前に一度だけ確かめ直す
const GENERATION_RECHECK_MS = 3000

/**
 * 通信が切れた依頼の回答がどうなったか。生成が終わると Realtime（ai_chat_generations）で取り直す。
 * messageId が null の間は確かめない
 */
export function useAiGeneration(conversationId: string, messageId: string | null) {
  const t = useT()
  return useQuery<ChatGenerationState>({
    queryKey: ['ai-generation', conversationId, messageId],
    queryFn: async () => {
      const read = async () => readJson<ChatGenerationState>(
        await fetchWithAuth(`/api/ai/conversations/${conversationId}/generation?messageId=${messageId}`),
        t('Could not check on the answer'),
        t,
      )
      const state = await read()
      if (state.status !== 'missing') return state
      await new Promise(resolve => setTimeout(resolve, GENERATION_RECHECK_MS))
      return read()
    },
    enabled: messageId !== null,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    // ポーリングではなく期限。サーバーの関数が打ち切られると終わった知らせが届かないため、上限の時刻に一度だけ確かめる
    refetchInterval: query => (query.state.data?.status === 'generating' ? query.state.data.remainingMs + 1000 : false),
  })
}

/**
 * 生成が終わった知らせを受けて、状態を確かめ直す。最初の確認の途中で知らせが届くと、invalidate だけでは
 * その（終わる前に読んだかもしれない）確認を使い回して取り直さないため、進行中の確認を捨ててから取り直す
 */
export async function refreshAiGeneration(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries({ queryKey: ['ai-generation'] })
  await queryClient.invalidateQueries({ queryKey: ['ai-generation'] })
}

/** 新しい会話を作る。作れなかったらトーストで知らせる（ボタン操作の結果のため） */
export function useCreateAiConversation(onCreated: (conversation: ConversationDto) => void) {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => readJson<ConversationDto>(
      await fetchWithAuth('/api/ai/conversations', { method: 'POST' }),
      t('Could not start a new conversation'),
      t,
    ),
    onSuccess: conversation => {
      queryClient.setQueryData<ConversationDto[]>(['ai-conversations'], prev => [conversation, ...(prev ?? [])])
      onCreated(conversation)
    },
    onError: error => toast.error(error.message),
  })
}

/** 生成中の回答を止める。止まるとサーバーがそこまでの回答を保存し、応答の受信が終わる。止められなければトーストで知らせる */
export function useStopAiMessage(conversationId: string) {
  const t = useT()
  return useMutation({
    mutationFn: async (messageId: string) => readJson<{ ok: true }>(
      await fetchWithAuth(`/api/ai/conversations/${conversationId}/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId }),
      }),
      t('Could not stop the answer'),
      t,
    ),
    onError: error => toast.error(error.message),
  })
}

/** 会話で使うモデルを切り替える。以降の依頼から反映される。失敗したら理由をトーストで知らせ、表示中のモデルは変えない */
export function useSetAiConversationModel(conversationId: string) {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (model: AiChatModel) => readJson<ConversationDto>(
      await fetchWithAuth(`/api/ai/conversations/${conversationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
      }),
      t('Could not change the model'),
      t,
    ),
    onSuccess: updated => {
      queryClient.setQueryData<ConversationDto[]>(['ai-conversations'], prev =>
        prev?.map(conversation => (conversation.id === updated.id ? { ...conversation, model: updated.model } : conversation)),
      )
    },
    onError: error => toast.error(error.message),
  })
}
