// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getProjectTagsByProjectIds } from './project-tags'

const { select } = vi.hoisted(() => ({ select: vi.fn() }))
vi.mock('@cairn/db', () => ({ db: { select }, projectTags: {}, tags: {} }))
vi.mock('drizzle-orm', () => ({ asc: vi.fn(), eq: vi.fn(), inArray: vi.fn() }))

describe('getProjectTagsByProjectIds', () => {
  beforeEach(() => { select.mockReset() })

  it('複数のタグをプロジェクトごとにまとめる', async () => {
    const chain = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => chain,
      orderBy: async () => [
        { projectId: 'p1', id: 't1', name: 'アイスクライミング', color: 'blue' },
        { projectId: 'p1', id: 't2', name: 'フリークライミング', color: 'rose' },
        { projectId: 'p2', id: 't2', name: 'フリークライミング', color: 'rose' },
      ],
    }
    select.mockReturnValue(chain)
    const result = await getProjectTagsByProjectIds(['p1', 'p2', 'p3'])
    expect(result.get('p1')?.map((tag) => tag.name)).toEqual(['アイスクライミング', 'フリークライミング'])
    expect(result.get('p2')).toEqual([{ id: 't2', name: 'フリークライミング', color: 'rose' }])
    expect(result.has('p3')).toBe(false)
  })

  it('対象が無ければ DB を引かない', async () => {
    expect((await getProjectTagsByProjectIds([])).size).toBe(0)
    expect(select).not.toHaveBeenCalled()
  })
})
