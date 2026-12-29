// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { z } from 'zod'
import { ACCENT_IDS, APPEARANCE_THEMES } from '../config/appearance'
import { AI_CHAT_MODELS, AI_CHAT_SYSTEM_PROMPT_MAX_LENGTH } from '../config/ai-chat-model'
import { AI_SEARCH_RECENCY_WEIGHTS } from '../config/ai-search-recency'
import { AI_CHAT_ACCESS_LEVELS } from '../config/ai-chat-access'
import { CALENDAR_WEEK_STARTS } from '../config/calendar'
import { isMilestoneReminderMinutes, type MilestoneReminderMinutes } from '../config/milestone-reminder'
import { LOCALE_PREFERENCES } from '../config/locale'
import { PROFILE_ATTRIBUTE_COLOR_IDS } from '../config/profile-attributes'
import { MAX_TAGS_PER_PROJECT } from '../config/project-tags'

const timeStringSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

const projectTagIdsSchema = z
  .array(z.string().uuid())
  .max(MAX_TAGS_PER_PROJECT)
  .refine(ids => new Set(ids).size === ids.length, { message: '同じタグは設定できません' })

export const createProjectSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().min(1).max(100),
  description: z.string().max(1000).optional(),
  statusId: z.string().uuid().optional(),
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  coverPhotoUrl: z.string().url().optional(),
  location: z.string().max(500).optional(),
  placeId: z.string().max(500).optional(),
  placePhotoName: z.string().max(500).optional(),
  memberUserIds: z.array(z.string().uuid()).optional(),
  tagIds: projectTagIdsSchema.optional(),
})

export const updateProjectStatusSchema = z.object({
  projectId: z.string().uuid(),
  statusId: z.string().uuid(),
})

export function isMilestonePeriodReversed(period: { startDate?: string | null | undefined; endDate?: string | null | undefined; startTime?: string | null | undefined; endTime?: string | null | undefined }): boolean {
  const { startDate, endDate, startTime, endTime } = period
  return !!startDate && !!endDate && (endDate < startDate || (startDate === endDate && !!startTime && !!endTime && endTime.slice(0, 5) < startTime.slice(0, 5)))
}

export const MILESTONE_PERIOD_ERROR = '終了日時は開始日時以降にしてください'

export const createMilestoneSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().max(1000).optional(),
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  startTime: timeStringSchema.optional(),
  endTime: timeStringSchema.optional(),
}).refine(data => !isMilestonePeriodReversed(data), { message: MILESTONE_PERIOD_ERROR })

export const patchMilestoneSchema = z.object({
  expectedUpdatedAt: z.string().datetime().optional(),
  title: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(1000).nullable().optional(),
  startDate: z.string().date().nullable().optional(),
  endDate: z.string().date().nullable().optional(),
  startTime: timeStringSchema.nullable().optional(),
  endTime: timeStringSchema.nullable().optional(),
  completed: z.boolean().optional(),
}).refine(
  data => Object.entries(data).some(([key, value]) => key !== 'expectedUpdatedAt' && value !== undefined),
  { message: 'At least one field is required' },
).refine(data => !isMilestonePeriodReversed(data), { message: MILESTONE_PERIOD_ERROR })

/** 1 件のメッセージに添付できるファイル数の上限（Web / モバイル / API で共通） */
export const MAX_MESSAGE_ATTACHMENTS = 10

export const postMessageSchema = z
  .object({
    channelId: z.string().uuid(),
    content: z.string().max(10000).default(''),
    messageType: z.enum(['text', 'html']).default('text'),
    clientMessageId: z.string().uuid().optional(),
    parentMessageId: z.string().uuid().optional(),
    attachmentFileIds: z.array(z.string().uuid()).max(MAX_MESSAGE_ATTACHMENTS).optional(),
  })
  .refine(
    (d) => d.content.length > 0 || (d.attachmentFileIds?.length ?? 0) > 0,
    { message: 'テキストまたは添付ファイルが必要です' },
  )

export const editMessageSchema = z.object({
  content: z.string().min(1).max(10000),
})

export const createTaskSchema = z.object({
  projectId: z.string().uuid().optional(),
  channelId: z.string().uuid().optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(10000).optional(),
  priority: z.enum(['high', 'medium', 'low']).default('medium'),
  assigneeId: z.string().uuid().optional(),
  dueDate: z.string().date().optional(),
}).refine(
  data => !(data.projectId && data.channelId),
  { message: 'projectId and channelId cannot both be specified' },
)

export const updateTaskSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(10000).nullable().optional(),
  priority: z.enum(['high', 'medium', 'low']).optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  dueDate: z.string().date().nullable().optional(),
  status: z.enum(['todo', 'in_progress', 'done']).optional(),
}).refine(
  data => Object.values(data).some(value => value !== undefined),
  { message: 'At least one field is required' },
)

export const patchProjectSchema = z.object({
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(1000).nullable().optional(),
  startDate: z.string().date().nullable().optional(),
  endDate: z.string().date().nullable().optional(),
  statusName: z.string().max(100).optional(),
  archived: z.boolean().optional(),
  coverPhotoUrl: z.string().url().nullable().optional(),
  placePhotoName: z.string().max(500).optional(),
  location: z.string().max(500).nullable().optional(),
  placeId: z.string().max(500).nullable().optional(),
  tagIds: projectTagIdsSchema.optional(),
}).refine(
  data => Object.values(data).some(value => value !== undefined),
  { message: 'At least one field is required' },
)

export const patchWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(1000).nullable().optional(),
  logoUrl: z.string().url().nullable().optional(),
}).refine(
  data => Object.values(data).some(value => value !== undefined),
  { message: 'At least one field is required' },
)

export const patchMeSchema = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  bio: z.string().max(1000).nullable().optional(),
  status: z.enum(['online', 'away', 'busy', 'offline']).optional(),
  statusMessage: z.string().max(100).nullable().optional(),
  aiNudgesEnabled: z.boolean().optional(),
  theme: z.enum(APPEARANCE_THEMES).optional(),
  accentId: z.enum(ACCENT_IDS).optional(),
  locale: z.enum(LOCALE_PREFERENCES).optional(),
  calendarWeekStart: z.enum(CALENDAR_WEEK_STARTS).optional(),
  milestoneReminderMinutes: z.custom<MilestoneReminderMinutes>(isMilestoneReminderMinutes).optional(),
}).refine(
  data => Object.values(data).some(value => value !== undefined),
  { message: 'At least one field is required' },
)

export const createProjectStatusSchema = z.object({
  name: z.string().trim().min(1).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
})

export const createProjectRoleSchema = z.object({
  name: z.string().trim().min(1).max(30),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
})

export const patchProjectRoleSchema = z.object({
  name: z.string().trim().min(1).max(30).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  sortOrder: z.number().int().min(0).optional(),
}).refine(
  data => Object.values(data).some(value => value !== undefined),
  { message: 'At least one field is required' },
)

export const assignProjectRoleSchema = z.object({
  roleId: z.string().uuid(),
})

const profileAttributeNameSchema = z.string().trim().min(1).max(20)
export const profileAttributeColorSchema = z.enum(PROFILE_ATTRIBUTE_COLOR_IDS)

export const createProfileAttributeSchema = z.object({
  name: profileAttributeNameSchema,
  color: profileAttributeColorSchema,
})

export const patchProfileAttributeSchema = z.object({
  name: profileAttributeNameSchema.optional(),
  color: profileAttributeColorSchema.optional(),
}).refine(
  data => Object.values(data).some(value => value !== undefined),
  { message: 'At least one field is required' },
)

// プロジェクトのタグ。名前の長さと色の制約はプロフィール属性と同じ
export const createProjectTagSchema = createProfileAttributeSchema
export const patchProjectTagSchema = patchProfileAttributeSchema

export const patchProfileAttributesSchema = z.object({
  attributeIds: z
    .array(z.string().uuid())
    .max(5)
    .superRefine((attributeIds, ctx) => {
      if (new Set(attributeIds).size !== attributeIds.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '同じ属性は設定できません' })
      }
    }),
})

// /ai の会話で使うモデルを切り替える（PATCH /api/ai/conversations/[id]）
/** 生成中の回答を止める。messageId は止める依頼（利用者のメッセージ）の ID */
export const stopAiMessageSchema = z.object({ messageId: z.string().uuid() })

export const patchAiConversationSchema = z.object({
  model: z.enum(AI_CHAT_MODELS),
})

export const patchWorkspaceSettingsSchema = z.object({
  // 空欄はUIの既定表示「プロジェクト」へ戻す意図なので、DBには null として保存する。
  projectLabel: z.string().trim().max(100).transform(value => value || null).nullable().optional(),
  aiNudgesPhaseOneEnabled: z.boolean().optional(),
  aiNudgesPhaseTwoEnabled: z.boolean().optional(),
  aiChatModel: z.enum(AI_CHAT_MODELS).optional(),
  // メンバーが会話ごとに選べるモデル。重複は除き、並びは AI_CHAT_MODELS の順にそろえる。
  // 既定モデル（aiChatModel）を含むかは保存済みの値と合わせて見る必要があるため、API 側で確かめる
  aiChatAllowedModels: z
    .array(z.enum(AI_CHAT_MODELS))
    .min(1)
    .transform(models => AI_CHAT_MODELS.filter(model => models.includes(model)))
    .optional(),
  aiChatAccess: z.enum(AI_CHAT_ACCESS_LEVELS).optional(),
  // 空白だけの入力は「未設定」に戻す意図なので null にし、チャットへ空の指示ブロックを渡さない。
  aiChatSystemPrompt: z.string().trim().max(AI_CHAT_SYSTEM_PROMPT_MAX_LENGTH).transform(value => value || null).nullable().optional(),
  aiSearchRecencyWeight: z.enum(AI_SEARCH_RECENCY_WEIGHTS).optional(),
}).refine(
  data => Object.values(data).some(value => value !== undefined),
  { message: 'At least one field is required' },
)
export type CreateProjectStatusInput = z.infer<typeof createProjectStatusSchema>
export type CreateProjectRoleInput = z.infer<typeof createProjectRoleSchema>
export type PatchProjectRoleInput = z.infer<typeof patchProjectRoleSchema>
export type AssignProjectRoleInput = z.infer<typeof assignProjectRoleSchema>

export const patchProjectStatusSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  sortOrder: z.string().max(100).optional(),
}).refine(
  data => Object.values(data).some(value => value !== undefined),
  { message: 'At least one field is required' },
)

export type EditMessageInput = z.infer<typeof editMessageSchema>
export type CreateProjectInput = z.infer<typeof createProjectSchema>
export type UpdateProjectStatusInput = z.infer<typeof updateProjectStatusSchema>
export type CreateMilestoneInput = z.infer<typeof createMilestoneSchema>
export type PatchMilestoneInput = z.infer<typeof patchMilestoneSchema>
export type PostMessageInput = z.infer<typeof postMessageSchema>
export type CreateTaskInput = z.infer<typeof createTaskSchema>
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>
export type PatchProjectInput = z.infer<typeof patchProjectSchema>
export type PatchWorkspaceInput = z.infer<typeof patchWorkspaceSchema>
export type PatchWorkspaceSettingsInput = z.infer<typeof patchWorkspaceSettingsSchema>
export type PatchMeInput = z.infer<typeof patchMeSchema>
export type CreateProfileAttributeInput = z.infer<typeof createProfileAttributeSchema>
export type PatchProfileAttributeInput = z.infer<typeof patchProfileAttributeSchema>
export type PatchProfileAttributesInput = z.infer<typeof patchProfileAttributesSchema>
export type PatchProjectStatusInput = z.infer<typeof patchProjectStatusSchema>

export interface AttachmentDto {
  id: string
  fileId: string
  fileName: string
  mimeType: string | null
  fileSize: number | null
  displayOrder: number
}
