// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server'
import { stopAiMessageSchema } from '@cairn/shared'
import { getAuthContext } from '@/lib/get-auth-context'
import { requireAiChatAccess } from '@/lib/ai/chat-access'

// 生成中の回答を止める。印を書くだけで、生成している関数がそれを読んで止まる（lib/ai/stop-watcher.ts）。
// 会話は作成者本人だけが止められる
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: conversationId } = await params
  const { ctx, error } = await getAuthContext()
  if (error) return error
  // /ai を使えるロールは owner が決める（設定の「AIエージェント」）
  const aiAccessDenied = await requireAiChatAccess(ctx)
  if (aiAccessDenied) return aiAccessDenied

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = stopAiMessageSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 })

  try {
    const { db, aiConversations } = await import('@cairn/db')
    const { and, eq, sql } = await import('drizzle-orm')
    const [updated] = await db
      .update(aiConversations)
      // 別のタブの依頼を同時に止めても互いに消さないよう、読んでから書かず DB 側で足す
      .set({
        stopRequestedMessageIds: sql`array_append(${aiConversations.stopRequestedMessageIds}, ${parsed.data.messageId}::uuid)`,
      })
      .where(
        and(
          eq(aiConversations.id, conversationId),
          eq(aiConversations.workspaceId, ctx.workspaceId),
          eq(aiConversations.createdBy, ctx.userId),
        ),
      )
      .returning({ id: aiConversations.id })
    if (!updated) return NextResponse.json({ error: '会話が見つかりません' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[POST /api/ai/conversations/[id]/stop]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
