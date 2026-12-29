// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server'
import { stopAiMessageSchema } from '@cairn/shared'
import { getAuthContext } from '@/lib/get-auth-context'
import { requireAiChatAccess } from '@/lib/ai/chat-access'
import { readChatGenerationState } from '@/lib/ai/chat-generation'

// 送った依頼（?messageId=）の回答が、生成中・保存済み・失敗のどれか。通信が切れた画面が続きを待つために読む。
// 会話は作成者本人だけが見られる
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: conversationId } = await params
  const { ctx, error } = await getAuthContext({ allowViewer: true })
  if (error) return error
  // /ai を使えるロールは owner が決める（設定の「AIエージェント」）
  const aiAccessDenied = await requireAiChatAccess(ctx)
  if (aiAccessDenied) return aiAccessDenied

  const parsed = stopAiMessageSchema.safeParse({ messageId: new URL(req.url).searchParams.get('messageId') })
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 })

  try {
    const { db, aiConversations } = await import('@cairn/db')
    const { and, eq } = await import('drizzle-orm')
    const [conversation] = await db
      .select({ id: aiConversations.id })
      .from(aiConversations)
      .where(
        and(
          eq(aiConversations.id, conversationId),
          eq(aiConversations.workspaceId, ctx.workspaceId),
          eq(aiConversations.createdBy, ctx.userId),
        ),
      )
      .limit(1)
    if (!conversation) return NextResponse.json({ error: '会話が見つかりません' }, { status: 404 })
    return NextResponse.json(await readChatGenerationState(conversationId, parsed.data.messageId))
  } catch (err) {
    console.error('[GET /api/ai/conversations/[id]/generation]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
