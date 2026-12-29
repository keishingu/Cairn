// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthContext } from '@/lib/get-auth-context'
import { getProjectTagsByProjectIds } from '@/lib/project-tags'
import { getWorkspaceRole } from '@/lib/access/membership'
import { getGuestVisibleProjectIds } from '@/lib/permissions'
import { hydrateMentions } from '@/lib/chat/mentions'
import { buildMentionNameMap } from '@/lib/chat/mention-name-map'
import { DUE_SOON_DAYS, STALLED_DAYS } from '@/lib/ai-nudges/rules'
import { workspaceMemberDisplayName } from '@/lib/workspace-member-display-name'
import { hasTaskChannelSchema } from '@/lib/tasks/schema-readiness'
import { taskChannelVisibilityCondition } from '@/lib/tasks/visibility'
import { AI_SEARCH_RECENCY_HALF_LIFE_DAYS, isAiSearchRecencyWeight, type AiSearchRecencyWeight } from '@cairn/shared'
import { searchChunks } from './search-chunks'
import {
  AI_RESEARCH_LIMITS,
  clampResearchLimit,
  detectProjectDeadlineRisk,
  detectResearchTaskRisks,
  isResearchTruncated,
  messageEvidence,
  projectEvidence,
  sortResearchRisks,
  taskEvidence,
  type ResearchEvidence,
  type ResearchRisk,
} from './research'

export class ResearchAccessError extends Error {
  readonly code = 'ACCESS_DENIED'
}

// 日時・カーソルなど入力値の誤り。権限不足と区別し、AI・MCP に直せる誤りとして返す
export class ResearchInputError extends Error {
  readonly code = 'INVALID_INPUT'
}

export interface ResearchScope {
  role: AuthContext['role']
  guestProjectIds: string[] | null
}

export async function resolveScope(ctx: AuthContext): Promise<ResearchScope> {
  // Tool execution can happen several seconds after route authentication. Re-evaluate active
  // membership at the read boundary so deactivation/access loss is not hidden by a long stream.
  const role = await getWorkspaceRole(ctx.workspaceId, ctx.userId)
  if (!role) throw new ResearchAccessError('このワークスペースへの有効なアクセス権がありません')
  return {
    role,
    guestProjectIds:
      role === 'guest' ? await getGuestVisibleProjectIds(ctx.workspaceId, ctx.userId) : null,
  }
}

export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

export function safeExternalUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

export interface ResearchProject {
  id: string
  title: string
  status: string | null
  tags: string[]
  startDate: string | null
  endDate: string | null
  archived: boolean
  updatedAt: string
  memberCount: number
  incompleteTaskCount: number
  overdueTaskCount: number
  totalTaskCount: number
  evidence: ResearchEvidence
}

export async function listResearchProjects(
  ctx: AuthContext,
  input: {
    limit?: number | undefined
    includeArchived?: boolean | undefined
    tagNames?: string[] | undefined
    onlyTagged?: boolean | undefined
  } = {},
) {
  const scope = await resolveScope(ctx)
  const limit = clampResearchLimit(input.limit, AI_RESEARCH_LIMITS.projects)
  const includeArchived = input.includeArchived ?? false
  const onlyTagged = input.onlyTagged ?? false
  const tagNames = [
    ...new Set((input.tagNames ?? []).map((name) => name.trim()).filter(Boolean)),
  ]
  if (scope.guestProjectIds?.length === 0) {
    return {
      ok: true as const,
      items: [] satisfies ResearchProject[],
      returnedCount: 0,
      totalCount: 0,
      truncated: false,
      appliedFilters: { includeArchived, tagNames, onlyTagged, limit },
    }
  }

  const {
    activeWorkspaceMembers,
    db,
    projectMembers,
    projects,
    projectStatuses,
    projectTags,
    tags,
    tasks,
  } = await import('@cairn/db')
  const { and, count, eq, inArray, or, sql } = await import('drizzle-orm')
  const taskVisibility = await hasTaskChannelSchema(db)
    ? taskChannelVisibilityCondition(ctx.userId)
    : undefined
  const conditions = [eq(projects.workspaceId, ctx.workspaceId)]
  if (!includeArchived) conditions.push(eq(projects.archived, false))
  if (scope.guestProjectIds) conditions.push(inArray(projects.id, scope.guestProjectIds))
  if (onlyTagged || tagNames.length > 0) {
    // 「アイス」で「アイスクライミング」にも当たるよう部分一致。件数の上限で切る前に絞る
    conditions.push(
      inArray(
        projects.id,
        db
          .select({ projectId: projectTags.projectId })
          .from(projectTags)
          .innerJoin(tags, eq(projectTags.tagId, tags.id))
          .where(
            and(
              eq(tags.workspaceId, ctx.workspaceId),
              // tagNames が空なら or() は undefined になり、タグ付き全件に当たる
              or(...tagNames.map((name) => sql`strpos(lower(${tags.name}), lower(${name})) > 0`)),
            ),
          ),
      ),
    )
  }

  const rows = await db
    .select({
      id: projects.id,
      title: projects.title,
      status: projectStatuses.name,
      startDate: projects.startDate,
      endDate: projects.endDate,
      archived: projects.archived,
      updatedAt: projects.updatedAt,
      totalCount: sql<number>`count(*) over()`,
    })
    .from(projects)
    .leftJoin(projectStatuses, eq(projects.statusId, projectStatuses.id))
    .where(and(...conditions))
    .orderBy(projects.archived, sql`${projects.updatedAt} desc`)
    .limit(limit + 1)

  const selected = rows.slice(0, limit)
  const projectIds = selected.map((row) => row.id)
  if (projectIds.length === 0) {
    return {
      ok: true as const,
      items: [] satisfies ResearchProject[],
      returnedCount: 0,
      totalCount: 0,
      truncated: false,
      appliedFilters: { includeArchived, tagNames, onlyTagged, limit },
    }
  }

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const [memberRows, taskRows, tagsByProject] = await Promise.all([
    db
      .select({ projectId: projectMembers.projectId, memberCount: count() })
      .from(projectMembers)
      .innerJoin(
        activeWorkspaceMembers,
        and(
          eq(activeWorkspaceMembers.workspaceId, ctx.workspaceId),
          eq(activeWorkspaceMembers.userId, projectMembers.userId),
        ),
      )
      .where(inArray(projectMembers.projectId, projectIds))
      .groupBy(projectMembers.projectId),
    db
      .select({
        projectId: tasks.projectId,
        totalTaskCount: count(),
        incompleteTaskCount: sql<number>`count(*) filter (where ${tasks.status} <> 'done')`,
        overdueTaskCount: sql<number>`count(*) filter (where ${tasks.status} <> 'done' and ${tasks.dueDate} < ${today})`,
      })
      .from(tasks)
      .where(and(
        eq(tasks.workspaceId, ctx.workspaceId),
        inArray(tasks.projectId, projectIds),
        taskVisibility,
      ))
      .groupBy(tasks.projectId),
    getProjectTagsByProjectIds(projectIds),
  ])
  const members = new Map(memberRows.map((row) => [row.projectId, Number(row.memberCount)]))
  const taskCounts = new Map(
    taskRows.map((row) => [
      row.projectId,
      {
        total: Number(row.totalTaskCount),
        incomplete: Number(row.incompleteTaskCount),
        overdue: Number(row.overdueTaskCount),
      },
    ]),
  )

  const items: ResearchProject[] = selected.map((row) => {
    const counts = taskCounts.get(row.id)
    const updatedAt = toIso(row.updatedAt)
    return {
      id: row.id,
      title: row.title,
      status: row.status ?? null,
      tags: (tagsByProject.get(row.id) ?? []).map((tag) => tag.name),
      startDate: row.startDate,
      endDate: row.endDate,
      archived: row.archived,
      updatedAt,
      memberCount: members.get(row.id) ?? 0,
      incompleteTaskCount: counts?.incomplete ?? 0,
      overdueTaskCount: counts?.overdue ?? 0,
      totalTaskCount: counts?.total ?? 0,
      evidence: projectEvidence(row.id, row.title, updatedAt),
    }
  })
  const totalCount = Number(selected[0]?.totalCount ?? 0)

  return {
    ok: true as const,
    items,
    returnedCount: items.length,
    totalCount,
    truncated: isResearchTruncated(totalCount, items.length),
    appliedFilters: { includeArchived, tagNames, onlyTagged, limit },
  }
}

export type TaskResearchFilter = 'overdue' | 'due_soon' | 'stalled' | 'unassigned'

export interface ResearchTask {
  id: string
  title: string
  status: 'todo' | 'in_progress' | 'done'
  priority: 'high' | 'medium' | 'low'
  assignee: { id: string; name: string } | null
  dueDate: string | null
  updatedAt: string
  projectId: string
  evidence: ResearchEvidence
}

export async function assertProjectAccess(ctx: AuthContext, scope: ResearchScope, projectId: string) {
  if (scope.guestProjectIds && !scope.guestProjectIds.includes(projectId)) {
    throw new ResearchAccessError('指定されたプロジェクトは見つからないか、アクセスできません')
  }
  const { db, projects } = await import('@cairn/db')
  const { and, eq } = await import('drizzle-orm')
  const [project] = await db
    .select({ id: projects.id, title: projects.title })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.workspaceId, ctx.workspaceId)))
    .limit(1)
  if (!project) {
    throw new ResearchAccessError('指定されたプロジェクトは見つからないか、アクセスできません')
  }
  return project
}

export async function listResearchProjectTasks(
  ctx: AuthContext,
  input: {
    projectId: string
    filters?: TaskResearchFilter[] | undefined
    limit?: number | undefined
  },
  now = new Date(),
) {
  const scope = await resolveScope(ctx)
  await assertProjectAccess(ctx, scope, input.projectId)
  const limit = clampResearchLimit(input.limit, AI_RESEARCH_LIMITS.tasks)
  const filters = [...new Set(input.filters ?? [])]
  const { db, profiles, tasks, workspaceMembers } = await import('@cairn/db')
  const { and, eq, gte, isNull, lt, lte, ne, or, sql } = await import('drizzle-orm')
  const taskVisibility = await hasTaskChannelSchema(db)
    ? taskChannelVisibilityCondition(ctx.userId)
    : undefined
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const dueSoon = new Date(`${today}T00:00:00Z`)
  dueSoon.setUTCDate(dueSoon.getUTCDate() + DUE_SOON_DAYS)
  const stalledBefore = new Date(now.getTime() - STALLED_DAYS * 86_400_000)
  const filterConditions = filters.map((filter) => {
    switch (filter) {
      case 'overdue':
        return and(ne(tasks.status, 'done'), lt(tasks.dueDate, today))
      case 'due_soon':
        return and(
          eq(tasks.status, 'todo'),
          gte(tasks.dueDate, today),
          lte(tasks.dueDate, dueSoon.toISOString().slice(0, 10)),
        )
      case 'stalled':
        return and(eq(tasks.status, 'in_progress'), lte(tasks.updatedAt, stalledBefore))
      case 'unassigned':
        return and(ne(tasks.status, 'done'), isNull(tasks.assigneeId))
    }
  })
  const conditions = [
    eq(tasks.workspaceId, ctx.workspaceId),
    eq(tasks.projectId, input.projectId),
    taskVisibility,
    filters.length > 0 ? or(...filterConditions) : undefined,
  ]
  const rows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      assigneeId: tasks.assigneeId,
      assigneeName: workspaceMemberDisplayName(workspaceMembers.displayName, profiles.displayName),
      dueDate: tasks.dueDate,
      updatedAt: tasks.updatedAt,
      totalCount: sql<number>`count(*) over()`,
    })
    .from(tasks)
    .leftJoin(profiles, eq(tasks.assigneeId, profiles.id))
    .leftJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.userId, tasks.assigneeId),
        eq(workspaceMembers.workspaceId, ctx.workspaceId),
      ),
    )
    .where(and(...conditions))
    .orderBy(sql`${tasks.dueDate} asc nulls last`, tasks.updatedAt)
    .limit(limit + 1)
  const selected = rows.slice(0, limit)
  const items: ResearchTask[] = selected.map((row) => {
    const updatedAt = toIso(row.updatedAt)
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      priority: row.priority,
      assignee:
        row.assigneeId && row.assigneeName
          ? { id: row.assigneeId, name: row.assigneeName }
          : null,
      dueDate: row.dueDate,
      updatedAt,
      projectId: input.projectId,
      evidence: taskEvidence({
        id: row.id,
        label: row.title,
        projectId: input.projectId,
        occurredAt: updatedAt,
      }),
    }
  })
  const totalCount = Number(selected[0]?.totalCount ?? 0)
  return {
    ok: true as const,
    items,
    returnedCount: items.length,
    totalCount,
    truncated: isResearchTruncated(totalCount, items.length),
    appliedFilters: { projectId: input.projectId, filters, limit, asOf: now.toISOString() },
  }
}

export async function getResearchRiskSnapshot(
  ctx: AuthContext,
  input: { includeArchived?: boolean | undefined } = {},
  now = new Date(),
) {
  const scope = await resolveScope(ctx)
  const includeArchived = input.includeArchived ?? false
  if (scope.guestProjectIds?.length === 0) {
    return {
      ok: true as const,
      risks: [] satisfies ResearchRisk[],
      returnedCount: 0,
      truncated: false,
      coverage: {
        projectsChecked: 0,
        totalVisibleProjects: 0,
        totalTasksConsidered: 0,
        asOf: now.toISOString(),
        includeArchived,
      },
    }
  }

  const { db, projects, tasks } = await import('@cairn/db')
  const { and, eq, gte, inArray, isNull, lt, lte, ne, or, sql } = await import('drizzle-orm')
  const taskVisibility = await hasTaskChannelSchema(db)
    ? taskChannelVisibilityCondition(ctx.userId)
    : undefined
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const dueSoon = new Date(`${today}T00:00:00Z`)
  dueSoon.setUTCDate(dueSoon.getUTCDate() + DUE_SOON_DAYS)
  const stalledBefore = new Date(now.getTime() - STALLED_DAYS * 86_400_000)
  const criticalOverdueBefore = new Date(`${today}T00:00:00Z`)
  criticalOverdueBefore.setUTCDate(criticalOverdueBefore.getUTCDate() - 7)
  const highStalledBefore = new Date(now.getTime() - 14 * 86_400_000)
  const highDueSoon = new Date(`${today}T00:00:00Z`)
  highDueSoon.setUTCDate(highDueSoon.getUTCDate() + 1)
  const projectConditions = [eq(projects.workspaceId, ctx.workspaceId)]
  if (!includeArchived) projectConditions.push(eq(projects.archived, false))
  if (scope.guestProjectIds) projectConditions.push(inArray(projects.id, scope.guestProjectIds))

  // `list_projects` はモデルへ返すデータを50件に制限する。一方スナップショットは
  // 古いプロジェクトの重大リスクも比較する必要があるため、内部集計では同じ認可範囲を全件走査する。
  const [taskRows, projectRows] = await Promise.all([
    db
      .select({
        id: tasks.id,
        projectId: tasks.projectId,
        title: tasks.title,
        status: tasks.status,
        priority: tasks.priority,
        assigneeId: tasks.assigneeId,
        dueDate: tasks.dueDate,
        updatedAt: tasks.updatedAt,
        totalCount: sql<number>`count(*) over()`,
      })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(
        and(
          eq(tasks.workspaceId, ctx.workspaceId),
          taskVisibility,
          ...projectConditions,
          ne(tasks.status, 'done'),
          or(
            lt(tasks.dueDate, today),
            and(
              eq(tasks.status, 'todo'),
              gte(tasks.dueDate, today),
              lte(tasks.dueDate, dueSoon.toISOString().slice(0, 10)),
            ),
            and(eq(tasks.status, 'in_progress'), lte(tasks.updatedAt, stalledBefore)),
            isNull(tasks.assigneeId),
          ),
        ),
      )
      .orderBy(
        sql`case
        when ${tasks.dueDate} < ${criticalOverdueBefore.toISOString().slice(0, 10)} then 0
        when ${tasks.dueDate} < ${today} then 1
        when ${tasks.status} = 'in_progress' and ${tasks.updatedAt} <= ${highStalledBefore} then 1
        when ${tasks.status} = 'todo' and ${tasks.dueDate} <= ${highDueSoon.toISOString().slice(0, 10)} then 1
        when ${tasks.priority} = 'high' and ${tasks.assigneeId} is null then 1
        else 2
      end`,
        sql`${tasks.dueDate} asc nulls last`,
        tasks.updatedAt,
      )
      .limit(AI_RESEARCH_LIMITS.risks + 1),
    db
      .select({
        id: projects.id,
        title: projects.title,
        endDate: projects.endDate,
        archived: projects.archived,
        updatedAt: projects.updatedAt,
        incompleteTaskCount: sql<number>`count(*) filter (where ${tasks.status} <> 'done')`,
        totalTaskCount: sql<number>`count(${tasks.id})`,
      })
      .from(projects)
      .leftJoin(
        tasks,
        and(
          eq(tasks.projectId, projects.id),
          eq(tasks.workspaceId, ctx.workspaceId),
          taskVisibility,
        ),
      )
      .where(and(...projectConditions))
      .groupBy(projects.id),
  ])

  const taskRisks = taskRows.slice(0, AI_RESEARCH_LIMITS.risks).flatMap((task) =>
    task.projectId
      ? detectResearchTaskRisks(
          {
            id: task.id,
            projectId: task.projectId,
            title: task.title,
            status: task.status,
            priority: task.priority,
            assigneeId: task.assigneeId,
            dueDate: task.dueDate,
            updatedAt: task.updatedAt,
          },
          now,
        )
      : [],
  )
  const projectRisks = projectRows.flatMap((project) => {
    const risk = detectProjectDeadlineRisk({
      id: project.id,
      title: project.title,
      endDate: project.endDate,
      incompleteTaskCount: Number(project.incompleteTaskCount),
      totalTaskCount: Number(project.totalTaskCount),
      archived: project.archived,
      updatedAt: new Date(project.updatedAt),
      now,
    })
    return risk ? [risk] : []
  })
  const allRisks = sortResearchRisks([...taskRisks, ...projectRisks])
  const risks = allRisks.slice(0, AI_RESEARCH_LIMITS.risks)
  const candidateTaskTotal = Number(taskRows[0]?.totalCount ?? 0)
  const totalTasksConsidered = projectRows.reduce(
    (sum, project) => sum + Number(project.totalTaskCount),
    0,
  )

  return {
    ok: true as const,
    risks,
    returnedCount: risks.length,
    truncated: candidateTaskTotal > AI_RESEARCH_LIMITS.risks || allRisks.length > risks.length,
    coverage: {
      projectsChecked: projectRows.length,
      totalVisibleProjects: projectRows.length,
      totalTasksConsidered,
      candidateTasksEvaluated: Math.min(taskRows.length, AI_RESEARCH_LIMITS.risks),
      asOf: now.toISOString(),
      includeArchived,
    },
  }
}

export interface ResearchChannelRow {
  id: string
  name: string
  type: string
  isPrivate: boolean
  projectId: string | null
}

export function canAccessResearchChannel(
  channel: Pick<ResearchChannelRow, 'id' | 'type' | 'isPrivate' | 'projectId'>,
  scope: { role: AuthContext['role']; guestProjectIds: string[] | null },
  joinedChannelIds: Set<string>,
): boolean {
  if (channel.type === 'dm') return false
  if (scope.role === 'guest') {
    if (channel.type === 'project') {
      return (
        !!channel.projectId &&
        !!scope.guestProjectIds?.includes(channel.projectId) &&
        (!channel.isPrivate || joinedChannelIds.has(channel.id))
      )
    }
    // Normal workspace channel lists show guests only channels they explicitly joined.
    return joinedChannelIds.has(channel.id)
  }
  return !channel.isPrivate || joinedChannelIds.has(channel.id)
}

export interface ResearchMessage {
  id: string
  channelId: string
  channelName: string
  projectId: string | null
  sender: { id: string; name: string }
  createdAt: string
  content: string
  contentTruncated: boolean
  replyToId: string | null
  hasDirectReply: boolean
  evidence: ResearchEvidence
}

export async function searchResearchChannelMessages(
  ctx: AuthContext,
  input: {
    query?: string | undefined
    projectId?: string | undefined
    channelId?: string | undefined
    lookbackDays?: number | undefined
    limit?: number | undefined
  },
  now = new Date(),
) {
  const scope = await resolveScope(ctx)
  const limit = clampResearchLimit(input.limit, AI_RESEARCH_LIMITS.messages)
  const lookbackDays = clampResearchLimit(
    input.lookbackDays ?? AI_RESEARCH_LIMITS.messageLookbackDefaultDays,
    AI_RESEARCH_LIMITS.messageLookbackMaxDays,
  )
  if (input.projectId) await assertProjectAccess(ctx, scope, input.projectId)

  const {
    channelMembers,
    channels,
    db,
    messages,
    milestones,
    profiles,
    projects,
    workspaceMembers,
  } = await import('@cairn/db')
  const { and, desc, eq, gt, ilike, inArray, isNull, ne, sql } = await import('drizzle-orm')
  const channelConditions = [
    sql`coalesce(${channels.workspaceId}, ${projects.workspaceId}) = ${ctx.workspaceId}::uuid`,
    ne(channels.type, 'dm'),
    input.projectId ? eq(channels.projectId, input.projectId) : undefined,
    input.channelId ? eq(channels.id, input.channelId) : undefined,
  ]
  const channelRows = await db
    .select({
      id: channels.id,
      name: sql<string>`coalesce(${milestones.title}, ${projects.title}, ${channels.name}, '名称なし')`,
      type: channels.type,
      isPrivate: channels.isPrivate,
      projectId: channels.projectId,
    })
    .from(channels)
    .leftJoin(projects, eq(channels.projectId, projects.id))
    .leftJoin(milestones, eq(channels.milestoneId, milestones.id))
    .where(and(...channelConditions))

  const joinedRows =
    channelRows.length > 0
      ? await db
          .select({ channelId: channelMembers.channelId })
          .from(channelMembers)
          .where(
            and(
              eq(channelMembers.userId, ctx.userId),
              inArray(
                channelMembers.channelId,
                channelRows.map((channel) => channel.id),
              ),
            ),
          )
      : []
  const joinedChannelIds = new Set(joinedRows.map((row) => row.channelId))
  const accessibleChannels = channelRows.filter((channel) =>
    canAccessResearchChannel(channel, scope, joinedChannelIds),
  )
  if (input.channelId && accessibleChannels.length === 0) {
    throw new ResearchAccessError('指定されたチャンネルは見つからないか、アクセスできません')
  }
  if (accessibleChannels.length === 0) {
    return {
      ok: true as const,
      items: [] satisfies ResearchMessage[],
      returnedCount: 0,
      totalCount: 0,
      truncated: false,
      appliedFilters: {
        query: input.query?.trim() || null,
        projectId: input.projectId ?? null,
        channelId: input.channelId ?? null,
        lookbackDays,
        limit,
        dmExcluded: true,
      },
    }
  }
  const channelMap = new Map(accessibleChannels.map((channel) => [channel.id, channel]))
  const since = new Date(now.getTime() - lookbackDays * 86_400_000)
  const query = input.query?.trim() ?? ''
  const rows = await db
    .select({
      id: messages.id,
      channelId: messages.channelId,
      senderId: messages.senderId,
      senderName: workspaceMemberDisplayName(workspaceMembers.displayName, profiles.displayName),
      createdAt: messages.createdAt,
      content: messages.content,
      replyToId: messages.parentMessageId,
      totalCount: sql<number>`count(*) over()`,
    })
    .from(messages)
    .innerJoin(profiles, eq(messages.senderId, profiles.id))
    .leftJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.userId, messages.senderId),
        eq(workspaceMembers.workspaceId, ctx.workspaceId),
      ),
    )
    .where(
      and(
        inArray(
          messages.channelId,
          accessibleChannels.map((channel) => channel.id),
        ),
        isNull(messages.deletedAt),
        ne(messages.messageType, 'system'),
        gt(messages.createdAt, since),
        query ? ilike(messages.content, `%${query}%`) : undefined,
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(limit + 1)
  const selected = rows.slice(0, limit)
  const selectedIds = selected.map((row) => row.id)
  const directReplyRows =
    selectedIds.length > 0
      ? await db
          .select({ parentMessageId: messages.parentMessageId })
          .from(messages)
          .where(
            and(
              inArray(messages.parentMessageId, selectedIds),
              inArray(
                messages.channelId,
                accessibleChannels.map((channel) => channel.id),
              ),
              isNull(messages.deletedAt),
            ),
          )
      : []
  const repliedIds = new Set(
    directReplyRows
      .map((row) => row.parentMessageId)
      .filter((id): id is string => typeof id === 'string'),
  )
  const mentionNameMap = await buildMentionNameMap(ctx.workspaceId, selected.map(row => row.content))

  // The SQL query is newest-first so it can cap efficiently; tools receive chronological data.
  const items: ResearchMessage[] = selected.reverse().map((row) => {
    const channel = channelMap.get(row.channelId)!
    const createdAt = toIso(row.createdAt)
    const hydrated = hydrateMentions(row.content, (id) => mentionNameMap.get(id))
    const contentTruncated = hydrated.length > AI_RESEARCH_LIMITS.messageContentChars
    return {
      id: row.id,
      channelId: row.channelId,
      channelName: channel.name,
      projectId: channel.projectId,
      sender: { id: row.senderId, name: row.senderName },
      createdAt,
      content: hydrated.slice(0, AI_RESEARCH_LIMITS.messageContentChars),
      contentTruncated,
      replyToId: row.replyToId,
      hasDirectReply: repliedIds.has(row.id),
      evidence: messageEvidence({
        id: row.id,
        label: `${channel.name} / ${row.senderName}`,
        channelId: row.channelId,
        projectId: channel.projectId,
        occurredAt: createdAt,
      }),
    }
  })
  const totalCount = Number(selected[0]?.totalCount ?? 0)
  return {
    ok: true as const,
    items,
    returnedCount: items.length,
    totalCount,
    truncated: isResearchTruncated(
      totalCount,
      items.length,
      items.some((item) => item.contentTruncated),
    ),
    appliedFilters: {
      query: query || null,
      projectId: input.projectId ?? null,
      channelId: input.channelId ?? null,
      lookbackDays,
      since: since.toISOString(),
      until: now.toISOString(),
      limit,
      dmExcluded: true,
    },
  }
}

export interface ResearchDocument {
  source: { type: string; id: string; name: string }
  similarity: number
  content: string
  contentTruncated: boolean
  evidence: ResearchEvidence
}

// owner が設定した資料検索の新しさの重み。CHECK 制約で守られる値なので、読めない・不正なときは既定へ黙って戻さずエラーにする
async function getAiSearchRecencyWeight(workspaceId: string): Promise<AiSearchRecencyWeight> {
  const { db, workspaces } = await import('@cairn/db')
  const { eq } = await import('drizzle-orm')
  const [workspace] = await db
    .select({ aiSearchRecencyWeight: workspaces.aiSearchRecencyWeight })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1)
  if (!workspace) throw new ResearchAccessError('ワークスペースが見つかりません')
  if (!isAiSearchRecencyWeight(workspace.aiSearchRecencyWeight)) {
    throw new Error(`Invalid workspaces.ai_search_recency_weight: ${workspace.aiSearchRecencyWeight}`)
  }
  return workspace.aiSearchRecencyWeight
}

export async function searchResearchDocuments(
  ctx: AuthContext,
  // recencyWeight はチャットの API が課金前に読んだ値を渡す。tool から呼ぶときは省き、ここで読む
  input: { query: string; limit?: number | undefined; recencyWeight?: AiSearchRecencyWeight },
) {
  const scope = await resolveScope(ctx)
  const limit = clampResearchLimit(input.limit, AI_RESEARCH_LIMITS.documents)
  const recencyWeight = input.recencyWeight ?? (await getAiSearchRecencyWeight(ctx.workspaceId))
  const chunks = await searchChunks(input.query, ctx.workspaceId, {
    limit: limit + 1,
    minSimilarity: 0.5,
    recencyHalfLifeDays: AI_SEARCH_RECENCY_HALF_LIFE_DAYS[recencyWeight],
    allowedProjectIds: scope.guestProjectIds,
    userId: ctx.userId,
    role: scope.role,
  })
  const selected = chunks.slice(0, limit)
  const { db, files, profiles, projects } = await import('@cairn/db')
  const { and, eq, inArray } = await import('drizzle-orm')
  const fileIds = selected.filter((chunk) => chunk.sourceType === 'file').map((chunk) => chunk.sourceId)
  const projectIds = selected
    .filter((chunk) => chunk.sourceType === 'project')
    .map((chunk) => chunk.sourceId)
  const memberIds = selected
    .filter((chunk) => chunk.sourceType === 'member')
    .map((chunk) => chunk.sourceId)
  const [fileRows, projectRows, memberRows] = await Promise.all([
    fileIds.length > 0
      ? db
          .select({
            id: files.id,
            name: files.fileName,
            type: files.fileType,
            metadata: files.metadata,
          })
          .from(files)
          .where(and(eq(files.workspaceId, ctx.workspaceId), inArray(files.id, fileIds)))
      : [],
    projectIds.length > 0
      ? db
          .select({ id: projects.id, name: projects.title })
          .from(projects)
          .where(and(eq(projects.workspaceId, ctx.workspaceId), inArray(projects.id, projectIds)))
      : [],
    memberIds.length > 0
      ? db
          .select({ id: profiles.id, name: profiles.displayName })
          .from(profiles)
          .where(inArray(profiles.id, memberIds))
      : [],
  ])
  const fileMap = new Map(fileRows.map((row) => [row.id, row]))
  const projectMap = new Map(projectRows.map((row) => [row.id, row.name]))
  const memberMap = new Map(memberRows.map((row) => [row.id, row.name]))

  const items: ResearchDocument[] = selected.flatMap((chunk) => {
    let name: string | undefined
    let href: string | undefined
    if (chunk.sourceType === 'file') {
      const file = fileMap.get(chunk.sourceId)
      if (!file) return []
      const metadata = (file.metadata ?? {}) as Record<string, unknown>
      const externalUrl = safeExternalUrl(metadata['externalUrl'])
      name = file.name
      href =
        file.type === 'link' && externalUrl
          ? externalUrl
          : `/api/attachments/${encodeURIComponent(file.id)}`
    } else if (chunk.sourceType === 'project') {
      name = projectMap.get(chunk.sourceId)
      href = `/projects?open=project-${encodeURIComponent(chunk.sourceId)}`
    } else if (chunk.sourceType === 'member') {
      name = memberMap.get(chunk.sourceId)
      href = `/members/${encodeURIComponent(chunk.sourceId)}`
    }
    if (!name || !href) return []
    const type = chunk.sourceType as ResearchEvidence['type']
    const contentTruncated = chunk.content.length > AI_RESEARCH_LIMITS.documentContentChars
    return [
      {
        source: { type: chunk.sourceType, id: chunk.sourceId, name },
        similarity: chunk.similarity,
        content: chunk.content.slice(0, AI_RESEARCH_LIMITS.documentContentChars),
        contentTruncated,
        evidence: { type, id: chunk.sourceId, label: name, href },
      },
    ]
  })
  return {
    ok: true as const,
    items,
    returnedCount: items.length,
    truncated: chunks.length > limit || items.some((item) => item.contentTruncated),
    appliedFilters: { query: input.query, limit, minSimilarity: 0.5, recencyWeight },
  }
}
