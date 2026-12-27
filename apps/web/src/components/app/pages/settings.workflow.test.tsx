// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@cairn/shared'
import { SettingsSectionContent } from './settings'

const { fetchWithAuth } = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }))

vi.mock('next/navigation', () => ({
  usePathname: () => '/settings/workflow',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/lib/fetch-with-auth', () => ({ fetchWithAuth }))
vi.mock('../settings-import', () => ({ SettingsImport: () => null }))
vi.mock('@/components/billing/credit-placement-board', () => ({ CreditPlacementBoard: () => null }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function renderWorkflow(wsRole: string, write?: () => Response, list?: () => Response) {
  fetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/me') return json({ id: 'user', wsRole })
    if (init?.method && write) return write()
    if (url === '/api/projects/statuses') {
      return list ? list() : json([{ id: 's1', name: '計画中', color: '#3B82F6', sortOrder: '1' }])
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><SettingsSectionContent section="workflow" /></QueryClientProvider>)
}

describe('ワークフロー設定のステータス', () => {
  beforeEach(() => { fetchWithAuth.mockReset() })

  it('member には変更操作を出さず、管理者が行うと案内する', async () => {
    renderWorkflow('member')
    expect(await screen.findByText('計画中')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '操作' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'ステータスを追加' })).toBeNull()
    expect(screen.getByText('ステータスの追加・編集・削除は管理者が行います。')).toBeInTheDocument()
  })

  it('追加時に名前が重複したら理由を表示する', async () => {
    renderWorkflow('admin', () => json({ error: 'API の固定文言' }, 409))
    await userEvent.click(await screen.findByRole('button', { name: 'ステータスを追加' }))
    await userEvent.type(screen.getByRole('textbox'), '計画中')
    await userEvent.click(screen.getByRole('button', { name: '追加' }))
    expect(await screen.findByText('同じ名前のステータスがすでにあります')).toBeInTheDocument()
  })

  it('通信に失敗したら、ブラウザの英文ではなく表示言語の文言を出す', async () => {
    renderWorkflow('admin', () => { throw new TypeError('Failed to fetch') })
    await userEvent.click(await screen.findByRole('button', { name: 'ステータスを追加' }))
    await userEvent.type(screen.getByRole('textbox'), '新規')
    await userEvent.click(screen.getByRole('button', { name: '追加' }))
    expect(await screen.findByText('追加に失敗しました')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '操作' }))
    await userEvent.click(screen.getByRole('button', { name: '編集' }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('更新に失敗しました')).toBeInTheDocument()
  })

  it('重複の理由は英語・韓国語にも訳がある', () => {
    const key = 'A status with this name already exists'
    expect(translate('en', key)).toBe(key)
    expect(translate('ko', key)).not.toBe(key)
  })

  it('編集時に名前が重複したら理由を表示する', async () => {
    renderWorkflow('admin', () => json({ error: 'API の固定文言' }, 409))
    await userEvent.click(await screen.findByRole('button', { name: '操作' }))
    await userEvent.click(screen.getByRole('button', { name: '編集' }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('同じ名前のステータスがすでにあります')).toBeInTheDocument()
  })

  it('一覧の取得に失敗したら、空ではなくエラーを表示する', async () => {
    renderWorkflow('admin', undefined, () => json({ error: 'Internal server error' }, 500))
    expect(await screen.findByText('ステータスを読み込めませんでした。再読み込みしてください。')).toBeInTheDocument()
  })
})
