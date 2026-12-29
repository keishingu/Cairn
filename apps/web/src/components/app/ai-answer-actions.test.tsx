// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AiAnswerActions } from './ai-answer-actions'
import { extractMentionIds, hasGroupMention } from '@/lib/chat/mentions'
import { fetchWithAuth } from '@/lib/fetch-with-auth'

const permissions = vi.hoisted(() => ({ canWrite: true, isGuest: false }))
vi.mock('@/lib/fetch-with-auth')
vi.mock('@/hooks/use-current-user', () => ({ useWorkspacePermissions: () => permissions, useCurrentUser: () => ({ data: undefined }) }))
vi.mock('./task-assignee-field', () => ({ TaskAssigneeField: () => null }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const posts = () => vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'POST')
let postStatus = 201

function setup(content: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><AiAnswerActions content={content}/></QueryClientProvider>)
}

describe('AI の回答への操作', () => {
  beforeEach(() => {
    permissions.canWrite = true
    postStatus = 201
    vi.mocked(fetchWithAuth).mockReset().mockImplementation(async (url, init) => {
      if (init?.method === 'POST') return json({ id: 'new', attachments: [] }, postStatus)
      if (url === '/api/workspaces/channels') return json([
        { id: 'general', name: '全体', parentChannelId: null, archived: false },
        { id: 'thread', name: '準備', parentChannelId: 'general', archived: false },
        { id: 'old', name: '終了済み', parentChannelId: null, archived: true },
      ])
      return json([])
    })
  })

  it('送り先を選んで送るまで投稿せず、メンバーの記法は通知の飛ばない名前に直して送る', async () => {
    setup('担当は <@11111111-1111-4111-8111-111111111111|山田> です')
    fireEvent.click(screen.getByRole('button', { name: 'チャットに送る' }))
    await screen.findByRole('option', { name: '全体 / 準備' })
    expect(screen.queryByRole('option', { name: '終了済み' })).toBeNull()
    expect(screen.getByRole('button', { name: '送信' })).toBeDisabled()
    expect(posts()).toHaveLength(0)

    fireEvent.change(screen.getByLabelText(/チャンネル/), { target: { value: 'thread' } })
    fireEvent.click(screen.getByRole('button', { name: '送信' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(posts()).toHaveLength(1)
    expect(posts()[0]![0]).toBe('/api/channels/thread/messages')
    expect(JSON.parse(posts()[0]![1]!.body as string).content).toBe('担当は @山田 です')
  })

  it('入れ子にした記法でも、全員へのメンションなどを残さない', async () => {
    setup('確認 <@x|<@all>> と <@a|<@b|<@all>>>')
    fireEvent.click(screen.getByRole('button', { name: 'チャットに送る' }))
    await screen.findByRole('option', { name: '全体' })
    const value = (screen.getByLabelText(/本文/) as HTMLTextAreaElement).value
    expect(value).toContain('確認')
    expect(hasGroupMention(value)).toBe(false)
    expect(extractMentionIds(value)).toEqual([])
  })

  it('投稿に失敗したらエラーを出し、直した内容を残す', async () => {
    postStatus = 500
    setup('回答')
    fireEvent.click(screen.getByRole('button', { name: 'チャットに送る' }))
    await screen.findByRole('option', { name: '全体' })
    fireEvent.change(screen.getByLabelText(/チャンネル/), { target: { value: 'general' } })
    fireEvent.change(screen.getByLabelText(/本文/), { target: { value: '直した内容' } })
    fireEvent.click(screen.getByRole('button', { name: '送信' }))
    expect(await screen.findByText('送信できませんでした。もう一度お試しください。')).toBeTruthy()
    expect(screen.getByLabelText(/本文/)).toHaveValue('直した内容')
  })

  it('長すぎる回答は、短くするまで送れない', async () => {
    setup('あ'.repeat(10_001))
    fireEvent.click(screen.getByRole('button', { name: 'チャットに送る' }))
    await screen.findByRole('option', { name: '全体' })
    fireEvent.change(screen.getByLabelText(/チャンネル/), { target: { value: 'general' } })
    expect(screen.getByRole('button', { name: '送信' })).toBeDisabled()
    expect(screen.getByText(/10000文字以内に短くしてください/)).toBeTruthy()
  })

  it('最初の行をタスク名、回答の全文を説明に入れて作成する', async () => {
    setup('## 備品の確認\n- ロープ')
    fireEvent.click(screen.getByRole('button', { name: 'タスク化する' }))
    expect(screen.getByDisplayValue('備品の確認')).toBeTruthy()
    expect(posts()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '追加' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(JSON.parse(posts()[0]![1]!.body as string)).toMatchObject({ title: '備品の確認', description: '## 備品の確認\n- ロープ' })
  })

  it('閲覧のみのメンバーにはコピーだけを出し、本文が無ければ何も出さない', () => {
    permissions.canWrite = false
    setup('回答')
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['コピー'])
  })
})
