// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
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

const step: Parts[number] = { type: 'step-start' }
const text = (value: string): Parts[number] => ({ type: 'text', text: value })
const settle = () => act(() => { vi.advanceTimersByTime(1000) })

describe('AI の進み具合の表示', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('応答が届く前は「考えています」と動く点だけを出す', () => {
    render(<AiProgress message={{ id: 'u', role: 'user', content: '質問' }}/>)
    expect(screen.getByRole('status').textContent).toBe('考えています...')
  })

  it('実行中の調べ物と、ここまでに調べた数を種類ごとに出す', () => {
    render(<AiProgress message={assistant([
      call('read_channel_messages', 'result', '1'),
      call('search_channel_messages', 'result', '2'),
      call('read_file', 'result', '3'),
      call('search_workspace_documents', 'call', '4'),
    ])}/>)
    expect(screen.getByText('資料を検索しています')).toBeTruthy()
    expect(screen.getByText('ここまでに調べたもの: チャット 2 · ファイル 1')).toBeTruthy()
  })

  it('往復のたびに文言を変え、書き始めたら「結果をまとめています」にする', () => {
    const parts: Parts = [step, call('list_channels', 'result', '1'), call('list_members', 'result', '2'), step]
    const { rerender } = render(<AiProgress message={assistant(parts)}/>)
    expect(screen.getByText('調べた内容を確認しています')).toBeTruthy()
    parts.push(call('read_channel_messages', 'result', '3'), step)
    rerender(<AiProgress message={assistant([...parts])}/>)
    settle()
    expect(screen.getByText('さらに深掘りしています')).toBeTruthy()
    parts.push(call('read_file', 'result', '4'), step)
    rerender(<AiProgress message={assistant([...parts])}/>)
    settle()
    expect(screen.getByText('情報を照らし合わせています')).toBeTruthy()
    rerender(<AiProgress message={assistant([...parts, text('結論は')])}/>)
    settle()
    expect(screen.getByText('結果をまとめています')).toBeTruthy()
  })

  it('一瞬で終わる調べ物も読めるように最低1秒は出し、停止はすぐ出す', () => {
    const { rerender } = render(<AiProgress message={assistant([step, call('read_file', 'call', '1')])}/>)
    const done = assistant([step, call('read_file', 'result', '1'), step])
    rerender(<AiProgress message={done}/>)
    act(() => { vi.advanceTimersByTime(900) })
    expect(screen.getByText('資料を読んでいます')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(100) })
    expect(screen.getByText('調べた内容を確認しています')).toBeTruthy()
    rerender(<AiProgress message={done} stopping/>)
    expect(screen.getByText('停止しています')).toBeTruthy()
  })

  it('通信が切れて続きを待っている間は、最後に見えていた動作ではなく待っていることを出す', () => {
    render(<AiProgress message={assistant([step, call('read_file', 'call', '1')])} waiting/>)
    expect(screen.getByText('回答の続きを待っています')).toBeTruthy()
  })

  it('調べ物をしない回答では「回答を書いています」にする', () => {
    render(<AiProgress message={assistant([step, text('こんにちは')])}/>)
    expect(screen.getByText('回答を書いています')).toBeTruthy()
  })
})
