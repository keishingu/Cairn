// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ProjectTagDto } from '@cairn/shared'

// 閲覧できるプロジェクトの判定は呼び出し側で済ませておくこと（渡された ID のタグをそのまま返す）
export async function getProjectTagsByProjectIds(projectIds: string[]) {
  const tagsByProject = new Map<string, ProjectTagDto[]>()
  if (projectIds.length === 0) return tagsByProject

  const { db, projectTags, tags } = await import('@cairn/db')
  const { asc, eq, inArray } = await import('drizzle-orm')
  const rows = await db
    .select({ projectId: projectTags.projectId, id: tags.id, name: tags.name, color: tags.color })
    .from(projectTags)
    .innerJoin(tags, eq(projectTags.tagId, tags.id))
    .where(inArray(projectTags.projectId, projectIds))
    .orderBy(asc(tags.name))
  for (const { projectId, ...tag } of rows) {
    const list = tagsByProject.get(projectId) ?? []
    list.push(tag as ProjectTagDto)
    tagsByProject.set(projectId, list)
  }
  return tagsByProject
}
