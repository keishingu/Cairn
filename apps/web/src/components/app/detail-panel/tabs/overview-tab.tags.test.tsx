// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectDto } from '@/app/api/projects/route'
import { InlineTags } from './overview-tab'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/hooks/use-current-user', () => ({ useWorkspacePermissions: () => ({ isAdmin: true, isMember: true }) }))

const ICE = { id: 'ice', name: 'アイスクライミング', color: 'blue' }
const FREE = { id: 'free', name: 'フリークライミング', color: 'amber' }
// メンバー詳細から開いたパネルのように、タグを持たない project
const partial = { id: 'p1', title: '湯川', tags: [] } as unknown as ProjectDto

function renderTags(onSave: (ids: string[]) => Promise<unknown>, tags: unknown[] = [ICE, FREE]) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  client.setQueryData(['projects'], [{ ...partial, tags: [ICE] }])
  client.setQueryData(['project-tags'], tags)
  return render(<QueryClientProvider client={client}><InlineTags project={partial} onSave={onSave}/></QueryClientProvider>)
}

describe('概要タブのタグ', () => {
  const onSave = vi.fn()
  beforeEach(() => { onSave.mockReset() })

  it('付いているタグを残したまま、2つ目のタグを足して保存する', async () => {
    onSave.mockResolvedValue(undefined)
    renderTags(onSave)
    await userEvent.click(screen.getByRole('button', { name: /アイスクライミング/ }))
    expect(screen.getByRole('button', { name: 'アイスクライミング' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'フリークライミング' }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave).toHaveBeenCalledWith(['ice', 'free'])
    await waitFor(() => expect(screen.queryByRole('button', { name: '保存' })).toBeNull())
  })

  it('保存に失敗したら選択を残してエラーを出す', async () => {
    renderTags(async () => { throw new Error('タグが見つかりません') })
    await userEvent.click(screen.getByRole('button', { name: /アイスクライミング/ }))
    await userEvent.click(screen.getByRole('button', { name: 'フリークライミング' }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('タグが見つかりません')).toBeVisible()
    expect(screen.getByRole('button', { name: 'フリークライミング' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('タグが未登録なら、追加場所を案内する', async () => {
    renderTags(onSave, [])
    await userEvent.click(screen.getByRole('button', { name: /アイスクライミング/ }))
    expect(screen.getByText(/設定の「プロジェクトタグ」で追加できます/)).toBeVisible()
  })
})
