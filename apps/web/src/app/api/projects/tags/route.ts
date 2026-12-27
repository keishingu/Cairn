// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server'
import { createProjectTagSchema } from '@cairn/shared'
import type { ProfileAttributeColor, ProjectTagDto } from '@cairn/shared'
import { getAuthContext } from '@/lib/get-auth-context'
import { requireRole } from '@/lib/permissions'

export async function GET() {
  const { ctx, error } = await getAuthContext({ allowViewer: true })
  if (error) return error

  try {
    const { db, tags } = await import('@cairn/db')
    const { asc, eq } = await import('drizzle-orm')
    const rows = await db
      .select({ id: tags.id, name: tags.name, color: tags.color })
      .from(tags)
      .where(eq(tags.workspaceId, ctx.workspaceId))
      .orderBy(asc(tags.name))

    return NextResponse.json(rows.map(row => ({
      ...row,
      color: row.color as ProfileAttributeColor,
    })) satisfies ProjectTagDto[])
  } catch (err) {
    console.error('[GET /api/projects/tags]', err)
    return NextResponse.json({ error: 'タグを取得できませんでした' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  const { ctx, error } = await getAuthContext()
  if (error) return error
  const forbidden = requireRole(ctx.role, 'admin')
  if (forbidden) return forbidden

  const parsed = createProjectTagSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'タグの形式が正しくありません' }, { status: 422 })
  }

  try {
    const { db, tags } = await import('@cairn/db')
    const [created] = await db
      .insert(tags)
      .values({ workspaceId: ctx.workspaceId, ...parsed.data })
      .returning({ id: tags.id, name: tags.name, color: tags.color })
    if (!created) throw new Error('Insert returned no rows')
    return NextResponse.json({
      ...created,
      color: created.color as ProfileAttributeColor,
    } satisfies ProjectTagDto, { status: 201 })
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
      return NextResponse.json({ error: '同じ名前のタグがすでにあります' }, { status: 409 })
    }
    console.error('[POST /api/projects/tags]', err)
    return NextResponse.json({ error: 'タグを追加できませんでした' }, { status: 500 })
  }
}
