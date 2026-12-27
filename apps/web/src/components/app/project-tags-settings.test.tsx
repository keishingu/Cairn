// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { ProjectTagsSettings } from './project-tags-settings'

const { fetchWithAuth } = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/fetch-with-auth', () => ({ fetchWithAuth }))
vi.mock('@/hooks/use-current-user', () => ({ useWorkspacePermissions: () => ({ isAdmin: true }) }))

async function addTag(write: () => Response) {
  fetchWithAuth.mockImplementation(async (_url: string, init?: RequestInit) => init
    ? write()
    : new Response(JSON.stringify([{ id: 't1', name: 'アイスクライミング', color: 'blue' }])))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><ProjectTagsSettings /></QueryClientProvider>)
  expect(await screen.findByText('アイスクライミング')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'タグを追加' }))
  await userEvent.type(screen.getByLabelText('タグ名'), 'アイスクライミング')
  await userEvent.click(screen.getByRole('button', { name: '追加' }))
}

it('タグ名が重複したら、API の文言ではなく表示言語の理由を出す', async () => {
  await addTag(() => new Response(JSON.stringify({ error: 'API の固定文言' }), { status: 409 }))
  expect(await screen.findByRole('alert')).toHaveTextContent('同じ名前のタグがすでにあります')
})

it('通信に失敗したら、ブラウザの英文ではなく表示言語の文言を出す', async () => {
  await addTag(() => { throw new TypeError('Failed to fetch') })
  expect(await screen.findByRole('alert')).toHaveTextContent('追加に失敗しました')
})
