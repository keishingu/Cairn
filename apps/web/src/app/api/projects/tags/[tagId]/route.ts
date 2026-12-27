// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server'
import { patchProjectTagSchema } from '@cairn/shared'
import type { ProfileAttributeColor, ProjectTagDto } from '@cairn/shared'
import { getAuthContext } from '@/lib/get-auth-context'
import { requireRole } from '@/lib/permissions'

type RouteParams = { params: Promise<{ tagId: string }> }

export async function PATCH(req: Request, { params }: RouteParams) {
  const { tagId } = await params
  const { ctx, error } = await getAuthContext()
  if (error) return error
  const forbidden = requireRole(ctx.role, 'admin')
  if (forbidden) return forbidden

  const parsed = patchProjectTagSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'タグの形式が正しくありません' }, { status: 422 })
  }

  try {
    const { db, tags } = await import('@cairn/db')
    const { and, eq } = await import('drizzle-orm')
    const [updated] = await db
      .update(tags)
      .set(parsed.data)
      .where(and(eq(tags.id, tagId), eq(tags.workspaceId, ctx.workspaceId)))
      .returning({ id: tags.id, name: tags.name, color: tags.color })
    if (!updated) return NextResponse.json({ error: 'タグが見つかりません' }, { status: 404 })
    return NextResponse.json({
      ...updated,
      color: updated.color as ProfileAttributeColor,
    } satisfies ProjectTagDto)
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
      return NextResponse.json({ error: '同じ名前のタグがすでにあります' }, { status: 409 })
    }
    console.error('[PATCH /api/projects/tags/[tagId]]', err)
    return NextResponse.json({ error: 'タグを更新できませんでした' }, { status: 500 })
  }
}

export async function DELETE(_req: Request, { params }: RouteParams) {
  const { tagId } = await params
  const { ctx, error } = await getAuthContext()
  if (error) return error
  const forbidden = requireRole(ctx.role, 'admin')
  if (forbidden) return forbidden

  try {
    const { db, tags } = await import('@cairn/db')
    const { and, eq } = await import('drizzle-orm')
    // project_tags の割当は外部キーの CASCADE で一緒に消える
    const [deleted] = await db
      .delete(tags)
      .where(and(eq(tags.id, tagId), eq(tags.workspaceId, ctx.workspaceId)))
      .returning({ id: tags.id })
    if (!deleted) return NextResponse.json({ error: 'タグが見つかりません' }, { status: 404 })
    return NextResponse.json({ id: deleted.id })
  } catch (err) {
    console.error('[DELETE /api/projects/tags/[tagId]]', err)
    return NextResponse.json({ error: 'タグを削除できませんでした' }, { status: 500 })
  }
}
