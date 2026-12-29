// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import React from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isConnectionLost, useAiConversationSync } from './use-ai-conversation-sync'
import { refreshAiGeneration } from './use-ai-conversations'
import { fetchWithAuth } from '@/lib/fetch-with-auth'

vi.mock('@/lib/fetch-with-auth', () => ({ fetchWithAuth: vi.fn() }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let saved: Array<{ id: string }> = []
let generation: () => Response = () => json({ status: 'missing' })

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const callbacks = { onSaved: vi.fn(), onResumed: vi.fn(), onIncomplete: vi.fn() }
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useAiConversationSync({ conversationId: 'c', isReceiving: false, ...callbacks }), { wrapper })
  return { queryClient, callbacks, result }
}

describe('通信が切れた回答の続き', () => {
  beforeEach(() => {
    saved = []
    vi.mocked(fetchWithAuth).mockImplementation(async input => (String(input).includes('/generation') ? generation() : json(saved)))
  })

  it('切断（TypeError）だけを続きを待つ対象にし、サーバーが返した失敗は対象にしない', () => {
    expect(isConnectionLost(new TypeError('Load failed'))).toBe(true)
    expect(isConnectionLost(new Error('{"error":"クレジットが不足しています"}'))).toBe(false)
  })

  it('生成中は待ち、終わった知らせで取り直して保存された回答に置き換える', async () => {
    generation = () => json({ status: 'generating', remainingMs: 200_000 })
    const { queryClient, callbacks, result } = setup()
    act(() => { result.current.sent('m'); result.current.lost() })
    await waitFor(() => expect(queryClient.getQueryData(['ai-generation', 'c', 'm'])).toBeTruthy())
    expect(result.current.waiting).toBe(true)

    generation = () => json({ status: 'saved' })
    saved = [{ id: 'm' }, { id: 'answer' }]
    await act(() => refreshAiGeneration(queryClient))
    await waitFor(() => expect(result.current.waiting).toBe(false))
    expect(callbacks.onSaved).toHaveBeenLastCalledWith(saved)
    expect(callbacks.onResumed).toHaveBeenCalledTimes(1)
    expect(result.current.incomplete).toBe(false)
  })

  it('最初の確認の返事を待つ間に終わった知らせが届いても、古い「生成中」で待ち続けない', async () => {
    let reply: (response: Response) => void = () => undefined
    let reads = 0
    vi.mocked(fetchWithAuth).mockImplementation(async input => {
      if (!String(input).includes('/generation')) return json(saved)
      reads += 1
      return reads === 1 ? new Promise<Response>(resolve => { reply = resolve }) : json({ status: 'saved' })
    })
    const { queryClient, callbacks, result } = setup()
    act(() => { result.current.sent('m'); result.current.lost() })
    await waitFor(() => expect(reads).toBe(1))

    saved = [{ id: 'm' }, { id: 'answer' }]
    await act(() => refreshAiGeneration(queryClient))
    await act(async () => reply(json({ status: 'generating', remainingMs: 200_000 })))
    await waitFor(() => expect(result.current.waiting).toBe(false))
    expect(reads).toBe(2)
    expect(callbacks.onResumed).toHaveBeenCalledTimes(1)
  })

  it('一度確かめ直しても回答が無ければ、待つのをやめて作れなかったことを知らせる', async () => {
    generation = () => json({ status: 'missing' })
    const { callbacks, result } = setup()
    act(() => { result.current.sent('m'); result.current.lost() })
    await waitFor(() => expect(result.current.incomplete).toBe(true), { timeout: 4500 })
    expect(result.current.waiting).toBe(false)
    expect(callbacks.onIncomplete).toHaveBeenCalledTimes(1)
    act(() => result.current.sent('m2'))
    expect(result.current.incomplete).toBe(false)
  })

  it('状態を確かめられないときは失敗と決めつけず、再読み込みで続きを受け取れる', async () => {
    generation = () => json({ error: 'x' }, 500)
    const { callbacks, result } = setup()
    act(() => { result.current.sent('m'); result.current.lost() })
    await waitFor(() => expect(result.current.syncError).toBe(true))
    expect(result.current.waiting).toBe(true)

    generation = () => json({ status: 'saved' })
    saved = [{ id: 'm' }]
    await act(() => result.current.reload())
    await waitFor(() => expect(result.current.waiting).toBe(false))
    expect(result.current.syncError).toBe(false)
    expect(callbacks.onIncomplete).not.toHaveBeenCalled()
  })
})
