// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { Message } from 'ai'
import { translate } from '@cairn/shared'
import { AiProgress } from './ai-progress'

vi.mock('@/components/locale-provider', () => ({
  useT: () => (message: string, values?: Record<string, string | number>) => translate('ja', message, values),
}))

type Parts = NonNullable<Message['parts']>
const call = (toolName: string, state: 'call' | 'result', id: string): Parts[number] => ({
  type: 'tool-invocation',
  toolInvocation: state === 'result'
    ? { state, toolCallId: id, toolName, args: {}, result: {} }
    : { state, toolCallId: id, toolName, args: {} },
})
const assistant = (parts: Parts): Message => ({ id: 'a', role: 'assistant', content: '', parts })

describe('AI の進み具合の表示', () => {
  it('応答が届く前は「考えています」だけを出す', () => {
    render(<AiProgress message={{ id: 'u', role: 'user', content: '質問' }}/>)
    expect(screen.getByRole('status').textContent?.trim()).toBe('考えています…')
  })

  it('実行中の調べ物と、ここまでに調べた数を種類ごとに出す', () => {
    render(<AiProgress message={assistant([
      call('read_channel_messages', 'result', '1'),
      call('search_channel_messages', 'result', '2'),
      call('read_file', 'result', '3'),
      call('list_members', 'call', '4'),
    ])}/>)
    expect(screen.getByText('メンバーを確認しています…')).toBeTruthy()
    expect(screen.getByText('ここまでに調べたもの: チャット 2 · ファイル 1')).toBeTruthy()
  })

  it('調べ終えて次を考えている間は「考えています」、回答を書き始めたら「書いています」にする', () => {
    const { rerender } = render(<AiProgress message={assistant([call('read_file', 'result', '1')])}/>)
    expect(screen.getByText('考えています…')).toBeTruthy()
    rerender(<AiProgress message={assistant([call('read_file', 'result', '1'), { type: 'text', text: '結論は' }])}/>)
    expect(screen.getByText('回答を書いています…')).toBeTruthy()
  })
})
