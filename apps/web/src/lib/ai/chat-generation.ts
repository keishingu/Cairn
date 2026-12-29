// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { after } from 'next/server'

// /ai の回答を生成している間だけ ai_chat_generations に行を置く。アプリを裏に回すなどで通信が切れた画面は、
// これを見て「まだ作っている」のか「失敗した」のかを判断する（docs/10_ai_member_design.md）。

/** これより古い行は、関数が maxDuration（300秒）で打ち切られて消せなかったものとして扱う */
export const CHAT_GENERATION_LIMIT_MS = 315_000

export type ChatGenerationState =
  /** 生成中。remainingMs を過ぎたら打ち切られたとみなす */
  | { status: 'generating'; remainingMs: number }
  /** 依頼と回答が保存された */
  | { status: 'saved' }
  /** 生成しておらず、保存もされていない（失敗した・サーバーに届かなかった） */
  | { status: 'missing' }

/** 生成を始めたことを記録する。記録できなくても回答は続ける（通信が切れたときに続きを待てなくなるだけ） */
export async function startChatGeneration(conversationId: string, messageId: string): Promise<void> {
  try {
    const { aiChatGenerations, db } = await import('@cairn/db')
    await db.insert(aiChatGenerations).values({ conversationId, messageId }).onConflictDoNothing()
  } catch (err) {
    console.error('[AI chat] failed to record the generation start:', err)
  }
}

/** 生成が終わった。保存を済ませてから呼ぶ（消した時点で、待っている画面が保存された回答を取りに来る） */
export async function endChatGeneration(messageId: string): Promise<void> {
  try {
    const { aiChatGenerations, db } = await import('@cairn/db')
    const { eq } = await import('drizzle-orm')
    await db.delete(aiChatGenerations).where(eq(aiChatGenerations.messageId, messageId))
  } catch (err) {
    console.error('[AI chat] failed to record the generation end:', err)
  }
}

/** 画面との通信が切れても、生成と保存が終わるまで関数を動かし続け、終わったら記録を消す */
export function finishChatGenerationInBackground(messageId: string, generation: Promise<void>): void {
  after(async () => {
    try {
      await generation
    } finally {
      await endChatGeneration(messageId)
    }
  })
}

export async function readChatGenerationState(conversationId: string, messageId: string): Promise<ChatGenerationState> {
  const { aiChatGenerations, aiMessages, db } = await import('@cairn/db')
  const { and, eq } = await import('drizzle-orm')
  // 生成中かを先に読む。逆にすると、2つの間に保存が終わったとき、保存済みなのに失敗と判断してしまう
  const [generation] = await db
    .select({ startedAt: aiChatGenerations.startedAt })
    .from(aiChatGenerations)
    .where(and(eq(aiChatGenerations.messageId, messageId), eq(aiChatGenerations.conversationId, conversationId)))
    .limit(1)
  const remainingMs = generation ? generation.startedAt.getTime() + CHAT_GENERATION_LIMIT_MS - Date.now() : 0
  if (remainingMs > 0) return { status: 'generating', remainingMs }
  const [saved] = await db
    .select({ id: aiMessages.id })
    .from(aiMessages)
    .where(and(eq(aiMessages.id, messageId), eq(aiMessages.conversationId, conversationId)))
    .limit(1)
  return { status: saved ? 'saved' : 'missing' }
}
