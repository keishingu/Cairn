// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

// AIアシスタントの会話を、サーバーが保存した内容で置き換える（送信済みのメッセージはサーバーを正とする）。
// useChat は会話ごとにメッセージを手元に持ち続ける（initialMessages は最初の表示にしか使わない）ため、
// 応答の後・会話を開いたとき・タブに戻ったときに取り直して置き換える。置き換えてよいかは ConversationServerSync が決める。

import React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { MessageDto } from '@/app/api/ai/conversations/[id]/messages/route'
import { ConversationServerSync } from '@/lib/ai/conversation-server-sync'
import { useAiGeneration } from './use-ai-conversations'
import { fetchWithAuth } from '@/lib/fetch-with-auth'

type LoadResult = 'applied' | 'waiting' | 'failed'

/**
 * 回答の受信が、サーバーの失敗ではなく通信の切断で終わったか（アプリを裏に回した・電波が切れた）。
 * fetch と受信中のストリームは切断を TypeError で知らせ、サーバーが返した失敗は Error になる
 */
export function isConnectionLost(error: Error | undefined): boolean {
  return error instanceof TypeError
}

export function useAiConversationSync({ conversationId, isReceiving, onSaved, onResumed, onIncomplete }: {
  conversationId: string
  /** 応答を受信している途中か（その間は置き換えない） */
  isReceiving: boolean
  /** 保存された会話で表示を置き換える */
  onSaved: (saved: MessageDto[]) => void
  /** 通信が切れた依頼の回答を受け取れた */
  onResumed: () => void
  /** 通信が切れた依頼の回答が作られなかった */
  onIncomplete: () => void
}) {
  const queryClient = useQueryClient()
  const syncRef = React.useRef(new ConversationServerSync())
  const inFlightIdRef = React.useRef<string | null>(null)
  const isReceivingRef = React.useRef(isReceiving)
  const onSavedRef = React.useRef(onSaved)
  const onResumedRef = React.useRef(onResumed)
  const onIncompleteRef = React.useRef(onIncomplete)
  // 描画が確定してから最新の値に合わせる（描画中に ref を書き換えると、捨てられた描画の値が残りうる）
  React.useLayoutEffect(() => {
    isReceivingRef.current = isReceiving
    onSavedRef.current = onSaved
    onResumedRef.current = onResumed
    onIncompleteRef.current = onIncomplete
  })
  const [syncError, setSyncError] = React.useState(false)
  // 通信が切れ、サーバーが作り続けている回答を待っている依頼
  const [lostId, setLostId] = React.useState<string | null>(null)
  const [incomplete, setIncomplete] = React.useState(false)

  const loadFromServer = React.useCallback(async (): Promise<LoadResult> => {
    const seq = syncRef.current.begin()
    try {
      const res = await fetchWithAuth(`/api/ai/conversations/${conversationId}/messages`)
      if (!res.ok) return 'failed'
      const saved = (await res.json()) as MessageDto[]
      const decision = syncRef.current.decide(saved.map(message => message.id), seq, isReceivingRef.current)
      if (decision === 'waiting') return 'waiting'
      // 'stale' は、より新しい取り直しを反映済みなので捨てる
      if (decision === 'apply') {
        onSavedRef.current(saved)
        queryClient.setQueryData(['ai-messages', conversationId], saved)
        setSyncError(false)
      }
      return 'applied'
    } catch {
      return 'failed'
    }
  }, [conversationId, queryClient])

  // 会話を開いたときと、タブに戻ってきたときにも取り直す（添付のリンクは1時間で切れるため、取得キャッシュの古さに任せない）
  React.useEffect(() => {
    const refresh = async () => {
      if ((await loadFromServer()) === 'failed') setSyncError(true)
    }
    void refresh()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [loadFromServer])

  const generation = useAiGeneration(conversationId, lostId)
  const generationStatus = generation.data?.status
  React.useEffect(() => {
    if (!lostId) return
    // 確かめられないときは失敗と決めつけず、待ったまま知らせる（もう一度確かめられる）
    setSyncError(generation.isError)
    if (generation.isError || !generationStatus || generationStatus === 'generating') return
    if (generationStatus === 'missing') {
      syncRef.current.abandoned(lostId)
      setLostId(null)
      setIncomplete(true)
      onIncompleteRef.current()
      return
    }
    let cancelled = false
    void loadFromServer().then(result => {
      if (cancelled) return
      setLostId(null)
      setSyncError(result !== 'applied')
      onResumedRef.current()
    })
    return () => { cancelled = true }
  }, [lostId, generationStatus, generation.isError, loadFromServer])

  return {
    /** 通信が切れた依頼の回答を待っている */
    waiting: lostId !== null,
    /** 通信が切れた依頼の回答が作られなかった（次に送るまで） */
    incomplete,
    /** 取り直せなかった・送った依頼が保存されなかった（黙って古い表示のままにせず知らせる） */
    syncError,
    reload: async () => {
      if (lostId) {
        await generation.refetch()
        return
      }
      setSyncError((await loadFromServer()) !== 'applied')
    },
    /** 依頼を送った。この ID が保存されるまで置き換えない */
    sent: (messageId: string) => {
      syncRef.current.sent(messageId)
      inFlightIdRef.current = messageId
      setIncomplete(false)
    },
    /** 回答を受け取り終える前に通信が切れた。サーバーは最後まで作るので、終わるまで待って受け取る */
    lost: () => {
      setLostId(inFlightIdRef.current)
      inFlightIdRef.current = null
    },
    /** 送信に失敗した。この依頼は保存されないため待つのをやめる（次に置き換えたとき画面からも消える） */
    failed: () => {
      if (inFlightIdRef.current) syncRef.current.abandoned(inFlightIdRef.current)
      inFlightIdRef.current = null
    },
    /**
     * 応答の受信が終わった。サーバーがまだ保存中のことがあるため、保存が追いつくまで少し待って取り直す。
     * 追いつかなければ、この依頼は保存されなかったものとして待つのをやめて知らせる（続けて送った依頼は引き続き待つ）
     */
    finished: async () => {
      const sentId = inFlightIdRef.current
      inFlightIdRef.current = null
      if (!sentId) return
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)))
        const result = await loadFromServer()
        if (result === 'applied' || !syncRef.current.isAwaiting(sentId)) return
      }
      syncRef.current.abandoned(sentId)
      setSyncError(true)
    },
  }
}
