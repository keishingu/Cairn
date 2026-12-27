// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  pgView,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { eq, sql } from 'drizzle-orm'
import { memberStatusEnum, projectMemberRoleEnum, userStatusEnum, workspaceRoleEnum } from './enums'

export interface WorkspaceCoverPhoto {
  id: string
  url: string
  storagePath: string
  name: string
}

export interface WorkspaceSettings {
  projectLabel?: string | null
  coverPhotos?: WorkspaceCoverPhoto[]
}

export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').primaryKey(),
    displayName: text('display_name').notNull(),
    // bot はアプリのインストールごとの送信者。auth.users を持たず、workspace_members にも入らない
    kind: text('kind').notNull().default('human'),
    bio: text('bio'),
    icalToken: text('ical_token').unique(),
    aiNudgesEnabled: boolean('ai_nudges_enabled').notNull().default(true),
    theme: text('theme').notNull().default('system'),
    accentId: text('accent_id').notNull().default('emerald'),
    locale: text('locale').notNull().default('system'),
    calendarWeekStart: text('calendar_week_start').notNull().default('sunday'),
    // 選択肢は @cairn/shared の MILESTONE_REMINDER_MINUTES と同じ。0 は通知しない
    milestoneReminderMinutes: integer('milestone_reminder_minutes').notNull().default(30),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('profiles_kind_check', sql`${t.kind} in ('human', 'bot', 'import')`),
    check('profiles_theme_check', sql`${t.theme} in ('light', 'system', 'dark')`),
    check(
      'profiles_accent_id_check',
      sql`${t.accentId} in ('emerald', 'blue', 'violet', 'rose', 'pink', 'amber', 'cyan')`,
    ),
    check('profiles_locale_check', sql`${t.locale} in ('ja', 'en', 'ko', 'system')`),
    check(
      'profiles_calendar_week_start_check',
      sql`${t.calendarWeekStart} in ('sunday', 'monday')`,
    ),
    check(
      'profiles_milestone_reminder_minutes_check',
      sql`${t.milestoneReminderMinutes} in (0, 10, 30, 60, 1440)`,
    ),
  ],
).enableRLS()

export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description'),
  logoUrl: text('logo_url'),
  settings: jsonb('settings').$type<WorkspaceSettings>(),
  // Phase 1 は構造化タスクを使う決定論的なリマインダー、Phase 2 は LLM 巡回である。
  // workspace 単位で明示的に分けることで、LLM の利用開始は owner の opt-in にする。
  aiNudgesPhaseOneEnabled: boolean('ai_nudges_phase_one_enabled').notNull().default(true),
  aiNudgesPhaseTwoEnabled: boolean('ai_nudges_phase_two_enabled').notNull().default(false),
  // Phase 2 の実際の利用量。月次請求額の推定ではなく、各AIプロバイダーが返したトークン数の累計を保持する。
  aiNudgesPhaseTwoInputTokens: bigint('ai_nudges_phase_two_input_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  aiNudgesPhaseTwoOutputTokens: bigint('ai_nudges_phase_two_output_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  aiNudgesPhaseTwoTotalTokens: bigint('ai_nudges_phase_two_total_tokens', { mode: 'number' })
    .notNull()
    .default(0),
  aiNudgesPhaseTwoRequestCount: bigint('ai_nudges_phase_two_request_count', { mode: 'number' })
    .notNull()
    .default(0),
  // AI チャット（/ai）で新しい会話を始めたときの既定モデル。値の集合は @cairn/shared の AI_CHAT_MODELS と同じ。
  aiChatModel: text('ai_chat_model').notNull().default('gpt-5'),
  // メンバーが会話ごとに選べるモデル。空にせず、既定モデル（ai_chat_model）を必ず含む（CHECK 制約）
  aiChatAllowedModels: text('ai_chat_allowed_models')
    .array()
    .notNull()
    .default(sql`ARRAY['gpt-5', 'claude-sonnet-5-5', 'claude-opus-5-5']::text[]`),
  // AI チャットへ毎回渡す、owner が書くワークスペース固有の追加指示（AGENTS.md 相当）。null は未設定。
  // 上限は @cairn/shared の AI_CHAT_SYSTEM_PROMPT_MAX_LENGTH と同じ。
  aiChatSystemPrompt: text('ai_chat_system_prompt'),
  // /ai の資料検索で新しいプロジェクト・ファイルを優先する重み。値の集合は @cairn/shared の AI_SEARCH_RECENCY_WEIGHTS と同じ。
  aiSearchRecencyWeight: text('ai_search_recency_weight').notNull().default('none'),
  // /ai を使えるロールの範囲（owner / admin / member。member はゲストを含む全員）。値は @cairn/shared の AI_CHAT_ACCESS_LEVELS と同じ
  aiChatAccess: text('ai_chat_access').notNull().default('member'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check(
    'workspaces_ai_chat_model_check',
    sql`${t.aiChatModel} in ('gpt-5', 'claude-sonnet-5-5', 'claude-opus-5-5')`,
  ),
  check(
    'workspaces_ai_chat_allowed_models_check',
    sql`cardinality(${t.aiChatAllowedModels}) > 0 and ${t.aiChatAllowedModels} <@ ARRAY['gpt-5', 'claude-sonnet-5-5', 'claude-opus-5-5']::text[] and ${t.aiChatModel} = any(${t.aiChatAllowedModels})`,
  ),
  check(
    'workspaces_ai_chat_access_check',
    sql`${t.aiChatAccess} in ('owner', 'admin', 'member')`,
  ),
  check(
    'workspaces_ai_chat_system_prompt_length_check',
    sql`char_length(${t.aiChatSystemPrompt}) <= 10000`,
  ),
  check(
    'workspaces_ai_search_recency_weight_check',
    sql`${t.aiSearchRecencyWeight} in ('none', 'weak', 'medium', 'strong')`,
  ),
]).enableRLS()

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    role: workspaceRoleEnum('role').notNull().default('member'),
    membershipStatus: memberStatusEnum('membership_status').notNull().default('active'),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    deactivatedBy: uuid('deactivated_by').references(() => profiles.id),
    avatarUrl: text('avatar_url'),
    displayName: text('display_name'),
    profileAttributes: jsonb('profile_attributes').$type<string[]>().notNull().default([]),
    status: userStatusEnum('status').notNull().default('online'),
    statusMessage: text('status_message'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.workspaceId, t.userId)],
).enableRLS()

// active membership の唯一の定義。「非活性化されたメンバーは所属していない」という
// 不変条件をここ 1 箇所に閉じ込め、認可・一覧・通知などの読み取りはこのビューを経由する。
// 各クエリで `membership_status = 'active'` を手で足す必要（＝足し忘れ）が構造的に消える。
// active の定義を変える場合（例: deactivated_at IS NULL も条件に足す）もこのビューだけを直せばよい。
export const activeWorkspaceMembers = pgView('active_workspace_members').as((qb) =>
  qb.select().from(workspaceMembers).where(eq(workspaceMembers.membershipStatus, 'active')),
)

export const workspaceProfileAttributes = pgTable(
  'workspace_profile_attributes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull().default('slate'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('workspace_profile_attributes_workspace_id_name_unique').on(t.workspaceId, t.name),
    check(
      'workspace_profile_attributes_color_check',
      sql`${t.color} in ('slate', 'blue', 'emerald', 'amber', 'violet', 'rose')`,
    ),
  ],
)

export const workspaceMemberProfileAttributes = pgTable(
  'workspace_member_profile_attributes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceMemberId: uuid('workspace_member_id')
      .notNull()
      .references(() => workspaceMembers.id, { onDelete: 'cascade' }),
    profileAttributeId: uuid('profile_attribute_id')
      .notNull()
      .references(() => workspaceProfileAttributes.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('workspace_member_profile_attributes_member_attribute_unique').on(
      t.workspaceMemberId,
      t.profileAttributeId,
    ),
    index('workspace_member_profile_attributes_attribute_idx').on(t.profileAttributeId),
  ],
)

export const tags = pgTable(
  'tags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull().default('slate'),
  },
  (t) => [
    unique().on(t.workspaceId, t.name),
    check('tags_color_check', sql`${t.color} in ('slate', 'blue', 'emerald', 'amber', 'violet', 'rose')`),
  ],
).enableRLS()

export const workspaceInvites = pgTable('workspace_invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => profiles.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  maxUses: integer('max_uses'),
  useCount: integer('use_count').notNull().default(0),
  role: workspaceRoleEnum('role').notNull().default('member'),
  // ゲスト招待の場合、参加時に自動追加するプロジェクト（循環参照回避のため FK は migration SQL のみ）
  projectId: uuid('project_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}).enableRLS()

export const projectStatuses = pgTable(
  'project_statuses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull().default('#3B82F6'),
    sortOrder: text('sort_order').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.workspaceId, t.name)],
).enableRLS()

// プロジェクト内の業務上の役割。legacyRole は段階移行中の旧 enum との互換用で、
// 表示名や色の共有元はこのテーブルとする。
export const projectRoles = pgTable(
  'project_roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull().default('#6B7280'),
    sortOrder: integer('sort_order').notNull(),
    legacyRole: projectMemberRoleEnum('legacy_role'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('project_roles_workspace_id_name_unique').on(t.workspaceId, t.name),
    unique('project_roles_workspace_id_legacy_role_unique').on(t.workspaceId, t.legacyRole),
  ],
)
