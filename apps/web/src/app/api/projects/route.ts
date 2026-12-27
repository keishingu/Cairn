// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server'
import { createProjectSchema } from '@cairn/shared'
import type { ProfileAttributeColor, ProjectTagDto } from '@cairn/shared'
import { getAuthContext } from '@/lib/get-auth-context'
import { requireRole } from '@/lib/permissions'
import { workspaceMemberDisplayName } from '@/lib/workspace-member-display-name'
import { hasTaskChannelSchema } from '@/lib/tasks/schema-readiness'
import { taskChannelVisibilityCondition } from '@/lib/tasks/visibility'
import { stripMentionsToText } from '@/lib/chat/mentions'
import { buildMentionNameMap } from '@/lib/chat/mention-name-map'

export interface ProjectDto {
  id: string
  title: string
  description: string | null
  statusName: string | null
  statusColor: string | null
  startDate: string | null
  endDate: string | null
  memberCount: number
  memberNames: string[]
  memberAvatarUrls: (string | null)[]
  taskCount: number
  completedTaskCount: number
  /** 自分がプロジェクトメンバーのとき true（一覧の「参加中」フィルタ用） */
  isJoined: boolean
  /** 自分がリーダーまたはサブリーダーのとき true（一覧の「主催」フィルタ用） */
  isHosting: boolean
  archived: boolean
  coverPhotoIdx: number
  coverPhotoUrl: string | null
  location: string | null
  placeId: string | null
  tags: ProjectTagDto[]
  latestMessage?: { senderName: string; content: string } | null
}

function coverPhotoIdxFromId(id: string): number {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) & 0xffff
  return h
}

export async function GET() {
  const { ctx, error: authError } = await getAuthContext({ allowViewer: true,
    allowApiToken: true,
    requiredApiTokenScope: 'read',
  })
  if (authError) return authError

  try {
    const { db } = await import('@cairn/db')
    const { projects, projectStatuses, projectMembers, tasks, channels, channelMembers, messages, userBlocks, profiles, workspaceMembers, activeWorkspaceMembers, projectTags, tags } = await import('@cairn/db')
    const { eq, count, and, inArray, isNull, desc, asc } = await import('drizzle-orm')
    const { sql } = await import('drizzle-orm')
    const channelSchemaReady = await hasTaskChannelSchema(db)

    // ゲストは参加中のプロジェクトのみ参照可能（getAuthContext が再照合した ctx.role で判定）
    const isGuest = ctx.role === 'guest'
    let visibleProjectIds: string[] | null = null
    if (isGuest) {
      const memberRows = await db
        .select({ projectId: projectMembers.projectId })
        .from(projectMembers)
        .innerJoin(projects, eq(projectMembers.projectId, projects.id))
        .where(and(eq(projectMembers.userId, ctx.userId), eq(projects.workspaceId, ctx.workspaceId)))
      visibleProjectIds = memberRows.map(r => r.projectId)
      if (visibleProjectIds.length === 0) return NextResponse.json([])
    }

    const rows = await db
      .select({
        id: projects.id,
        title: projects.title,
        description: projects.description,
        statusName: projectStatuses.name,
        statusColor: projectStatuses.color,
        startDate: projects.startDate,
        endDate: projects.endDate,
        archived: projects.archived,
        coverPhotoUrl: projects.coverPhotoUrl,
        location: projects.location,
        placeId: projects.placeId,
      })
      .from(projects)
      .leftJoin(projectStatuses, eq(projects.statusId, projectStatuses.id))
      .where(
        visibleProjectIds
          ? and(eq(projects.workspaceId, ctx.workspaceId), inArray(projects.id, visibleProjectIds))
          : eq(projects.workspaceId, ctx.workspaceId),
      )

    visibleProjectIds = rows.map(r => r.id)
    if (visibleProjectIds.length === 0) return NextResponse.json([])

    const [counts, memberRows, userMemberRows, taskRows, tagRows, latestMessageRows] = await Promise.all([
      db
        .select({ projectId: projectMembers.projectId, n: count() })
        .from(projectMembers)
        .innerJoin(activeWorkspaceMembers, and(
          eq(activeWorkspaceMembers.workspaceId, ctx.workspaceId),
          eq(activeWorkspaceMembers.userId, projectMembers.userId),
        ))
        .where(inArray(projectMembers.projectId, visibleProjectIds))
        .groupBy(projectMembers.projectId),
      db
        .select({
          projectId: projectMembers.projectId,
          displayName: workspaceMemberDisplayName(workspaceMembers.displayName, profiles.displayName),
          avatarUrl: workspaceMembers.avatarUrl,
        })
        .from(projectMembers)
        .innerJoin(activeWorkspaceMembers, and(
          eq(activeWorkspaceMembers.workspaceId, ctx.workspaceId),
          eq(activeWorkspaceMembers.userId, projectMembers.userId),
        ))
        .innerJoin(profiles, eq(projectMembers.userId, profiles.id))
        .leftJoin(workspaceMembers, and(eq(workspaceMembers.userId, profiles.id), eq(workspaceMembers.workspaceId, ctx.workspaceId)))
        .where(inArray(projectMembers.projectId, visibleProjectIds))
        .orderBy(projectMembers.createdAt),
      db
        .select({ projectId: projectMembers.projectId, role: projectMembers.role })
        .from(projectMembers)
        .where(eq(projectMembers.userId, ctx.userId)),
      db
        .select({
          projectId: tasks.projectId,
          total: count(),
          completed: sql<number>`count(*) filter (where ${tasks.status} = 'done')`,
        })
        .from(tasks)
        .leftJoin(channels, channelSchemaReady ? eq(tasks.channelId, channels.id) : sql`false`)
        .where(channelSchemaReady
          ? and(inArray(tasks.projectId, visibleProjectIds), taskChannelVisibilityCondition(ctx.userId))
          : inArray(tasks.projectId, visibleProjectIds))
        .groupBy(tasks.projectId),
      db
        .select({ projectId: projectTags.projectId, id: tags.id, name: tags.name, color: tags.color })
        .from(projectTags)
        .innerJoin(tags, eq(projectTags.tagId, tags.id))
        .where(inArray(projectTags.projectId, visibleProjectIds))
        .orderBy(asc(tags.name)),
      db
        .selectDistinctOn([channels.projectId], {
          projectId: channels.projectId,
          senderName: workspaceMemberDisplayName(workspaceMembers.displayName, profiles.displayName),
          content: messages.content,
        })
        .from(messages)
        .innerJoin(channels, eq(messages.channelId, channels.id))
        .innerJoin(profiles, eq(messages.senderId, profiles.id))
        // 履歴上の発言者は非活性メンバーでも本人名義を維持する。
        .leftJoin(workspaceMembers, and(eq(workspaceMembers.userId, profiles.id), eq(workspaceMembers.workspaceId, ctx.workspaceId)))
        .where(and(
          inArray(channels.projectId, visibleProjectIds),
          eq(channels.type, 'project'),
          sql`coalesce(${channels.workspaceId}, ${ctx.workspaceId}) = ${ctx.workspaceId}`,
          isNull(messages.deletedAt),
          sql`(${channels.isPrivate} = false or exists (
            select 1 from ${channelMembers}
            where ${channelMembers.channelId} = ${channels.id} and ${channelMembers.userId} = ${ctx.userId}
          ))`,
          sql`not exists (
            select 1 from ${userBlocks}
            where (${userBlocks.blockerId} = ${ctx.userId} and ${userBlocks.blockedId} = ${messages.senderId})
               or (${userBlocks.blockedId} = ${ctx.userId} and ${userBlocks.blockerId} = ${messages.senderId})
          )`,
        ))
        .orderBy(channels.projectId, desc(messages.createdAt), desc(messages.id)),
    ])

    const mentionNameMap = await buildMentionNameMap(ctx.workspaceId, latestMessageRows.map(row => row.content))
    const latestMessageMap = new Map(latestMessageRows.map(row => [row.projectId, {
      senderName: row.senderName,
      content: stripMentionsToText(row.content, id => mentionNameMap.get(id)).replace(/\s+/g, ' ').trim(),
    }]))

    const countMap = new Map(counts.map(r => [r.projectId, Number(r.n)]))

    const memberNamesMap = new Map<string, string[]>()
    const memberAvatarUrlsMap = new Map<string, (string | null)[]>()
    for (const row of memberRows) {
      const names = memberNamesMap.get(row.projectId) ?? []
      const avatarUrls = memberAvatarUrlsMap.get(row.projectId) ?? []
      if (names.length < 4) {
        names.push(row.displayName)
        avatarUrls.push(row.avatarUrl ?? null)
      }
      memberNamesMap.set(row.projectId, names)
      memberAvatarUrlsMap.set(row.projectId, avatarUrls)
    }

    const userProjectRoleMap = new Map(userMemberRows.map(r => [r.projectId, r.role]))
    const taskMap = new Map(taskRows.map(r => [r.projectId, { total: Number(r.total), completed: Number(r.completed) }]))

    const tagsMap = new Map<string, ProjectTagDto[]>()
    for (const { projectId, id, name, color } of tagRows) {
      const projectTagList = tagsMap.get(projectId) ?? []
      projectTagList.push({ id, name, color: color as ProfileAttributeColor })
      tagsMap.set(projectId, projectTagList)
    }

    const result: ProjectDto[] = rows.map(r => {
      const myRole = userProjectRoleMap.get(r.id)
      return {
        id: r.id,
        title: r.title,
        description: r.description,
        statusName: r.statusName ?? null,
        statusColor: r.statusColor ?? null,
        startDate: r.startDate,
        endDate: r.endDate,
        archived: r.archived,
        memberCount: countMap.get(r.id) ?? 0,
        memberNames: memberNamesMap.get(r.id) ?? [],
        memberAvatarUrls: memberAvatarUrlsMap.get(r.id) ?? [],
        taskCount: taskMap.get(r.id)?.total ?? 0,
        completedTaskCount: taskMap.get(r.id)?.completed ?? 0,
        isJoined: myRole !== undefined,
        isHosting: myRole === 'leader' || myRole === 'subleader',
        coverPhotoIdx: coverPhotoIdxFromId(r.id),
        coverPhotoUrl: r.coverPhotoUrl ?? null,
        location: r.location ?? null,
        placeId: r.placeId ?? null,
        tags: tagsMap.get(r.id) ?? [],
        latestMessage: latestMessageMap.get(r.id) ?? null,
      }
    })

    return NextResponse.json(result)
  } catch (err) {
    console.error('[/api/projects] DB query failed:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  const { ctx, error: authError } = await getAuthContext()
  if (authError) return authError

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = createProjectSchema.safeParse({ ...(body as object), workspaceId: ctx.workspaceId })
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 })
  }
  const { DATE_ORDER_ERROR, isEndBeforeStart } = await import('@/lib/date-range')
  if (isEndBeforeStart(parsed.data.startDate, parsed.data.endDate)) {
    return NextResponse.json({ error: DATE_ORDER_ERROR }, { status: 422 })
  }

  const forbidden = requireRole(ctx.role, 'admin')
  if (forbidden) return forbidden

  try {
    const { db } = await import('@cairn/db')
    const { projects, channels, projectRoles, projectStatuses, projectMembers, workspaceMembers, activeWorkspaceMembers, profiles, projectTags, tags } = await import('@cairn/db')
    const { eq, and, asc, inArray } = await import('drizzle-orm')
    const selectedMemberIds = [...new Set(parsed.data.memberUserIds ?? [])]

    let statusName: string | null = null
    let statusColor: string | null = null
    if (parsed.data.statusId) {
      const [status] = await db
        .select({ name: projectStatuses.name, color: projectStatuses.color })
        .from(projectStatuses)
        .where(and(eq(projectStatuses.id, parsed.data.statusId), eq(projectStatuses.workspaceId, ctx.workspaceId)))
        .limit(1)
      if (!status) return NextResponse.json({ error: 'ステータスが見つかりません' }, { status: 422 })
      statusName = status.name
      statusColor = status.color
    }

    let selectedTags: ProjectTagDto[] = []
    const tagIds = parsed.data.tagIds ?? []
    if (tagIds.length > 0) {
      const tagRows = await db
        .select({ id: tags.id, name: tags.name, color: tags.color })
        .from(tags)
        .where(and(inArray(tags.id, tagIds), eq(tags.workspaceId, ctx.workspaceId)))
        .orderBy(asc(tags.name))
      if (tagRows.length !== tagIds.length) {
        return NextResponse.json({ error: 'タグが見つかりません' }, { status: 422 })
      }
      selectedTags = tagRows.map(tag => ({ ...tag, color: tag.color as ProfileAttributeColor }))
    }

    if (selectedMemberIds.length > 0) {
      // 新規プロジェクトに追加できるのは active メンバーのみ
      const wsRows = await db
        .select({ userId: activeWorkspaceMembers.userId })
        .from(activeWorkspaceMembers)
        .where(and(eq(activeWorkspaceMembers.workspaceId, ctx.workspaceId), inArray(activeWorkspaceMembers.userId, selectedMemberIds)))

      if (wsRows.length !== selectedMemberIds.length) {
        return NextResponse.json({ error: 'User is not a workspace member' }, { status: 422 })
      }
    }

    let coverPhotoUrl = parsed.data.coverPhotoUrl ?? null

    if (parsed.data.placePhotoName && !coverPhotoUrl) {
      const { fetchAndStoreCoverFromPlace } = await import('@/lib/cover-photo')
      coverPhotoUrl = await fetchAndStoreCoverFromPlace(parsed.data.placePhotoName)
    }

    const inserted = await db.transaction(async (tx) => {
      if (selectedTags.length > 0) {
        // 上の確認の後、カバー写真の取得中にタグが削除されることがある。割当まで削除を待たせ、
        // 既に消えていたらプロジェクトごと作らない（タグの無いプロジェクトだけが残らないようにする）
        const lockedTags = await tx
          .select({ id: tags.id })
          .from(tags)
          .where(and(inArray(tags.id, tagIds), eq(tags.workspaceId, ctx.workspaceId)))
          .for('key share')
        if (lockedTags.length !== tagIds.length) return null
      }

      const [row] = await tx
        .insert(projects)
        .values({
          workspaceId: ctx.workspaceId,
          title: parsed.data.title,
          description: parsed.data.description ?? null,
          statusId: parsed.data.statusId ?? null,
          startDate: parsed.data.startDate ?? null,
          endDate: parsed.data.endDate ?? null,
          coverPhotoUrl,
          location: parsed.data.location ?? null,
          placeId: parsed.data.placeId ?? null,
          createdBy: ctx.userId,
        })
        .returning({ id: projects.id, title: projects.title, description: projects.description, startDate: projects.startDate, endDate: projects.endDate, coverPhotoUrl: projects.coverPhotoUrl, location: projects.location })

      if (!row) throw new Error('Insert returned no rows')

      await tx.insert(channels).values({
        workspaceId: ctx.workspaceId,
        projectId: row.id,
        type: 'project',
      })

      if (selectedTags.length > 0) {
        await tx.insert(projectTags).values(selectedTags.map(tag => ({ projectId: row.id, tagId: tag.id })))
      }

      if (selectedMemberIds.length > 0) {
        const [defaultRole] = await tx
          .select({ id: projectRoles.id })
          .from(projectRoles)
          .where(and(eq(projectRoles.workspaceId, ctx.workspaceId), eq(projectRoles.legacyRole, 'member')))

        await tx.insert(projectMembers).values(
          selectedMemberIds.map(userId => ({
            projectId: row.id,
            userId,
            role: 'member' as const,
            roleId: defaultRole?.id ?? null,
            attendance: 'attending' as const,
          })),
        )
      }

      return row
    })
    if (!inserted) {
      return NextResponse.json({ error: 'タグが見つかりません' }, { status: 422 })
    }

    let memberNames: string[] = []
    let memberAvatarUrls: (string | null)[] = []
    if (selectedMemberIds.length > 0) {
      const memberRows = await db
        .select({
          userId: profiles.id,
          displayName: workspaceMemberDisplayName(workspaceMembers.displayName, profiles.displayName),
          avatarUrl: workspaceMembers.avatarUrl,
        })
        .from(profiles)
        .leftJoin(workspaceMembers, and(eq(workspaceMembers.userId, profiles.id), eq(workspaceMembers.workspaceId, ctx.workspaceId)))
        .where(inArray(profiles.id, selectedMemberIds))

      const memberMap = new Map(memberRows.map(row => [row.userId, row]))
      const selectedMembers = selectedMemberIds
        .map(userId => memberMap.get(userId))
        .filter((row): row is NonNullable<typeof row> => row !== undefined)

      memberNames = selectedMembers.slice(0, 4).map(row => row.displayName)
      memberAvatarUrls = selectedMembers.slice(0, 4).map(row => row.avatarUrl ?? null)
    }

    try {
      const { inngest } = await import('@/lib/inngest/client')
      await inngest.send({
        name: 'project/upserted',
        data: { projectId: inserted.id, workspaceId: ctx.workspaceId },
      })
    } catch (e) {
      console.warn('[/api/projects] Inngest event send failed (indexing skipped):', e)
    }

    return NextResponse.json({
      id: inserted.id,
      title: inserted.title,
      description: inserted.description,
      statusName,
      statusColor,
      startDate: inserted.startDate,
      endDate: inserted.endDate,
      memberCount: selectedMemberIds.length,
      memberNames,
      memberAvatarUrls,
      taskCount: 0,
      completedTaskCount: 0,
      // 作成時のメンバーは常に member ロールで追加するため、主催（leader/subleader）にはならない
      isJoined: selectedMemberIds.includes(ctx.userId),
      isHosting: false,
      archived: false,
      coverPhotoIdx: coverPhotoIdxFromId(inserted.id),
      coverPhotoUrl: inserted.coverPhotoUrl ?? null,
      location: inserted.location ?? null,
      placeId: parsed.data.placeId ?? null,
      tags: selectedTags,
      latestMessage: null,
    } satisfies ProjectDto, { status: 201 })
  } catch (err) {
    console.error('[/api/projects POST] DB query failed:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
