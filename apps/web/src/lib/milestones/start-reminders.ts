// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import {
  parseLocalePreference,
  resolveLocale,
  translate,
  type AppLocale,
} from '@cairn/shared'

// マイルストーンの日付・時刻は、カレンダーや iCal と同じく Asia/Tokyo として扱う
const TIME_ZONE = 'Asia/Tokyo'
/** 日付だけのマイルストーンは、前日のこの時刻に通知する */
const DATE_ONLY_REMINDER_TIME = '18:00'

export interface MilestoneReminderPush {
  userId: string
  workspaceId: string
  title: string
  body: string
  url: string
}

export function milestoneStartsAt(startDate: string, startTime: string | null): Date {
  return new Date(`${startDate}T${startTime ?? '00:00:00'}+09:00`)
}

export function milestoneReminderText(
  locale: AppLocale,
  milestone: { title: string; projectTitle: string; startDate: string; startTime: string | null },
): { title: string; body: string } {
  const when = new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    ...(milestone.startTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const : {}),
  }).format(milestoneStartsAt(milestone.startDate, milestone.startTime))
  return {
    title: translate(locale, 'Upcoming: {title}', { title: milestone.title }),
    body: `${when} · ${milestone.projectTitle}`,
  }
}

/**
 * 通知時刻を過ぎ、まだ始まっておらず、この開始日時の通知を送っていない（マイルストーン, 宛先）の組。
 * 通知時刻ちょうどではなく開始までを対象にするので、cron が止まっていた分や直前に作られた予定も拾う。
 */
async function selectDueReminders(now: Date, milestoneId?: string) {
  const {
    activeWorkspaceMembers,
    channels,
    db,
    milestones,
    milestoneStartReminders,
    profiles,
    projectMembers,
    projects,
  } = await import('@cairn/db')
  const { and, eq, gt, isNotNull, sql } = await import('drizzle-orm')

  const nowSql = sql`${now.toISOString()}::timestamptz`
  const startsAt = sql`((${milestones.startDate} + coalesce(${milestones.startTime}, time '00:00')) at time zone ${sql.raw(`'${TIME_ZONE}'`)})`
  const remindAt = sql`(case
    when ${milestones.startTime} is null
      then (${milestones.startDate} - 1 + time ${sql.raw(`'${DATE_ONLY_REMINDER_TIME}'`)}) at time zone ${sql.raw(`'${TIME_ZONE}'`)}
    else ${startsAt} - make_interval(mins => ${profiles.milestoneReminderMinutes})
  end)`

  return db
    .select({
      milestoneId: milestones.id,
      title: milestones.title,
      // where で非 null に絞っている
      startDate: sql<string>`${milestones.startDate}::text`,
      startTime: milestones.startTime,
      projectId: projects.id,
      projectTitle: projects.title,
      workspaceId: projects.workspaceId,
      channelId: channels.id,
      userId: profiles.id,
      locale: profiles.locale,
    })
    .from(milestones)
    .innerJoin(projects, eq(projects.id, milestones.projectId))
    .innerJoin(channels, eq(channels.milestoneId, milestones.id))
    .innerJoin(projectMembers, eq(projectMembers.projectId, projects.id))
    .innerJoin(
      activeWorkspaceMembers,
      and(
        eq(activeWorkspaceMembers.workspaceId, projects.workspaceId),
        eq(activeWorkspaceMembers.userId, projectMembers.userId),
      ),
    )
    .innerJoin(profiles, eq(profiles.id, projectMembers.userId))
    .where(
      and(
        milestoneId ? eq(milestones.id, milestoneId) : undefined,
        eq(milestones.completed, false),
        eq(projects.archived, false),
        isNotNull(milestones.startDate),
        gt(profiles.milestoneReminderMinutes, 0),
        sql`${remindAt} <= ${nowSql}`,
        sql`${startsAt} > ${nowSql}`,
        sql`not exists (
          select 1 from ${milestoneStartReminders}
          where ${milestoneStartReminders.milestoneId} = ${milestones.id}
            and ${milestoneStartReminders.userId} = ${profiles.id}
            and ${milestoneStartReminders.startsAt} = ${startsAt}
        )`,
      ),
    )
}

export async function findDueMilestoneIds(now = new Date()): Promise<string[]> {
  const rows = await selectDueReminders(now)
  return [...new Set(rows.map((row) => row.milestoneId))]
}

/**
 * 1件のマイルストーンのアプリ内通知を作り、Push を送る宛先を返す。
 * 送信記録の一意制約を取れた宛先だけに作るので、重複実行・再試行でも二重にならない。
 */
export async function createMilestoneStartReminders(
  milestoneId: string,
  now = new Date(),
): Promise<MilestoneReminderPush[]> {
  const { db, milestoneStartReminders, notifications } = await import('@cairn/db')
  const due = await selectDueReminders(now, milestoneId)
  if (due.length === 0) return []

  return db.transaction(async (tx) => {
    const claimed = await tx
      .insert(milestoneStartReminders)
      .values(due.map((row) => ({
        milestoneId: row.milestoneId,
        userId: row.userId,
        startsAt: milestoneStartsAt(row.startDate, row.startTime),
      })))
      .onConflictDoNothing()
      .returning({ userId: milestoneStartReminders.userId })
    const claimedIds = new Set(claimed.map((row) => row.userId))
    const targets = due
      .filter((row) => claimedIds.has(row.userId))
      .map((row) => ({
        row,
        ...milestoneReminderText(resolveLocale(parseLocalePreference(row.locale), null), row),
        url: `/chats/${row.channelId}`,
      }))
    if (targets.length === 0) return []

    await tx.insert(notifications).values(targets.map(({ row, title, body, url }) => ({
      userId: row.userId,
      workspaceId: row.workspaceId,
      type: 'milestone' as const,
      title,
      body,
      // url は、milestone 種別を知らない旧版のアプリでもチャットへ遷移できるように入れる
      data: { milestoneId: row.milestoneId, projectId: row.projectId, channelId: row.channelId, url },
    })))

    return targets.map(({ row, title, body, url }) => ({
      userId: row.userId,
      workspaceId: row.workspaceId,
      title,
      body,
      url,
    }))
  })
}
