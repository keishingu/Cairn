// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateText, streamText, tool, type LanguageModelV1 } from 'ai'
import { z } from 'zod'
import { chatLanguageModel } from './client'
import { answerMaxSteps, FINAL_ANSWER_INSTRUCTION, noAnswerNotice, withFinalAnswer } from './final-answer-middleware'

// 実 API には接続せず、AI SDK が送るリクエスト本文と、上限に達したときの終わり方を確認する

type Reply = 'tool' | 'text' | 'empty'
interface SentRequest { headers: Headers; body: Record<string, unknown> }

function anthropicReply(kind: Reply, n: number): Response {
  const block = kind === 'tool'
    ? [
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_${n}`, name: 'lookup' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"q":"a"}' } },
        { type: 'content_block_stop', index: 0 },
      ]
    : kind === 'text'
      ? [
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '回答です' } },
          { type: 'content_block_stop', index: 0 },
        ]
      : []
  const events = [
    { type: 'message_start', message: { id: `msg_${n}`, model: 'claude-sonnet-5-5', usage: { input_tokens: 1, output_tokens: 1 } } },
    ...block,
    { type: 'message_delta', delta: { stop_reason: kind === 'tool' ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ]
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

function openaiReply(kind: Reply, n: number): Response {
  const delta = kind === 'tool'
    ? { tool_calls: [{ index: 0, id: `call_${n}`, type: 'function', function: { name: 'lookup', arguments: '{"q":"a"}' } }] }
    : { content: kind === 'text' ? '回答です' : '' }
  const chunk = (d: unknown, finish: string | null) =>
    `data: ${JSON.stringify({ id: `c${n}`, created: 0, model: 'gpt-5', choices: [{ index: 0, delta: d, finish_reason: finish }] })}\n\n`
  return new Response(`${chunk({ role: 'assistant', ...delta }, null)}${chunk({}, kind === 'tool' ? 'tool_calls' : 'stop')}data: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

async function run(
  model: 'claude-sonnet-5-5' | 'gpt-5',
  reply: (request: SentRequest, n: number) => Reply | Response,
  options: { stepLimit: number; answerBy?: number },
) {
  const requests: SentRequest[] = []
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    const request = { headers: new Headers(init.headers), body: JSON.parse(String(init.body)) as Record<string, unknown> }
    requests.push(request)
    const kind = reply(request, requests.length)
    if (typeof kind !== 'string') return kind
    return model === 'gpt-5' ? openaiReply(kind, requests.length) : anthropicReply(kind, requests.length)
  })
  const errors: unknown[] = []
  const result = streamText({
    model: chatLanguageModel(model, { locale: 'ja', ...options }),
    messages: [
      { role: 'user', content: '前の質問' },
      { role: 'assistant', content: '前の回答' },
      { role: 'user', content: '調べて' },
    ],
    tools: { lookup: tool({ description: '検索', parameters: z.object({ q: z.string() }), execute: async () => ({ ok: true }) }) },
    maxSteps: answerMaxSteps(options.stepLimit),
    onError: ({ error }) => { errors.push(error) },
  })
  await result.consumeStream()
  return { requests, errors, text: await result.text, finishReason: await result.finishReason }
}

const hasInstruction = (request: SentRequest) => JSON.stringify(request.body['messages']).includes('<step-limit>')
/** 伸びていく会話の比較用に、動くキャッシュ境界を除いた送信メッセージ */
const messagesOf = (request: SentRequest) =>
  JSON.parse(JSON.stringify(request.body['messages'], (key, value: unknown) => (key === 'cache_control' ? undefined : value))) as {
    role: string
    content: Record<string, unknown>[]
  }[]

describe('上限に達しても回答を書いて終わらせる', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('上限のステップでは tool を残したまま回答の指示を足し、その回答で終わる', async () => {
    const { requests, text, errors } = await run('claude-sonnet-5-5', (r) => (hasInstruction(r) ? 'text' : 'tool'), { stepLimit: 3 })

    expect(errors).toEqual([])
    expect(text).toBe('回答です')
    expect(requests.map(hasInstruction)).toEqual([false, false, true])
    // tools と tool_choice は変えない（キャッシュを外さない）
    expect(requests[2]!.body['tools']).toEqual(requests[0]!.body['tools'])
    expect(requests[2]!.body['tool_choice']).toEqual({ type: 'auto' })
    // 指示は tool 結果の後ろに置き、キャッシュ境界は指示の側へ動く
    const last = (requests[2]!.body['messages'] as { content: Record<string, unknown>[] }[]).at(-1)!.content
    expect(last.map((part) => part['type'])).toEqual(['tool_result', 'text'])
    expect(last[1]).toEqual({ type: 'text', text: FINAL_ANSWER_INSTRUCTION, cache_control: { type: 'ephemeral' } })
  })

  it('Claude が指示に反して tool を呼び続けても、予備のステップは tools を残したまま tool_choice none で送る', async () => {
    const { requests, text, finishReason } = await run(
      'claude-sonnet-5-5',
      (r) => ((r.body['tool_choice'] as { type: string }).type === 'none' ? 'text' : 'tool'),
      { stepLimit: 3 },
    )

    expect(requests).toHaveLength(4)
    expect(requests.map((r) => r.body['tool_choice'])).toEqual([{ type: 'auto' }, { type: 'auto' }, { type: 'auto' }, { type: 'none' }])
    expect(requests[3]!.body['tools']).toEqual(requests[0]!.body['tools'])
    // 内部の目印は API へ送らない
    expect(requests[3]!.headers.has('x-cairn-disable-tools')).toBe(false)
    // 前のステップで送った履歴を書き換えない
    const previous = messagesOf(requests[2]!)
    expect(messagesOf(requests[3]!).slice(0, previous.length)).toEqual(previous)
    expect(text).toBe('回答です')
    expect(finishReason).toBe('stop')
  })

  it('GPT-5 でも、指示に反したときは tool_choice none の予備のステップで回答する', async () => {
    const { requests, text } = await run('gpt-5', (r) => (r.body['tool_choice'] === 'none' ? 'text' : 'tool'), { stepLimit: 3 })

    expect(requests.map((r) => r.body['tool_choice'])).toEqual(['auto', 'auto', 'auto', 'none'])
    expect(requests[3]!.body['tools']).toEqual(requests[0]!.body['tools'])
    expect(requests[3]!.headers.has('x-cairn-disable-tools')).toBe(false)
    expect(text).toBe('回答です')
  })

  it('上限より前に回答できた依頼には何も足さない', async () => {
    const { requests } = await run('claude-sonnet-5-5', (_r, n) => (n === 2 ? 'text' : 'tool'), { stepLimit: 3 })

    expect(requests).toHaveLength(2)
    expect(requests.some(hasInstruction)).toBe(false)
  })

  it('時間切れなら、ステップが残っていても次のステップで回答させる', async () => {
    const { requests, text } = await run('claude-sonnet-5-5', (r) => (hasInstruction(r) ? 'text' : 'tool'), { stepLimit: 8, answerBy: Date.now() - 1 })

    expect(requests).toHaveLength(2)
    expect(text).toBe('回答です')
  })

  it('通信の再試行はステップに数えず、早く回答へ移らない', async () => {
    const { requests } = await run(
      'claude-sonnet-5-5',
      (r, n) => (n === 1 ? new Response('{"type":"error","error":{"type":"overloaded_error","message":"x"}}', { status: 529 }) : hasInstruction(r) ? 'text' : 'tool'),
      { stepLimit: 3 },
    )

    expect(requests.map(hasInstruction)).toEqual([false, false, false, true])
  }, 15_000)

  it('回答のステップが何も書かずに終わったら、空のままにせず理由を伝える', async () => {
    const { text } = await run('claude-sonnet-5-5', (r) => (hasInstruction(r) ? 'empty' : 'tool'), { stepLimit: 2 })

    expect(text).toBe('（調べる量が多く、回答をまとめられませんでした。期間や対象を絞って、もう一度質問してください）')
  })

  it('generateText（スキルのテスト実行）でも、回答のステップが空なら理由を伝え、書けた回答は変えない', async () => {
    const generate = async (answer: string) => {
      let calls = 0
      const model: LanguageModelV1 = {
        specificationVersion: 'v1',
        provider: 'fake',
        modelId: 'fake',
        defaultObjectGenerationMode: undefined,
        doStream: () => Promise.reject(new Error('使わない')),
        doGenerate: async () => {
          calls += 1
          return {
            rawCall: { rawPrompt: null, rawSettings: {} },
            usage: { promptTokens: 1, completionTokens: 1 },
            ...(calls <= 2
              ? { finishReason: 'tool-calls', toolCalls: [{ toolCallType: 'function', toolCallId: `t${calls}`, toolName: 'lookup', args: '{}' }] }
              : { finishReason: 'stop', text: answer }),
          }
        },
      }
      const { text } = await generateText({
        model: withFinalAnswer(model, { stepLimit: 2, locale: 'en' }),
        prompt: '調べて',
        tools: { lookup: tool({ parameters: z.object({}), execute: async () => ({ ok: true }) }) },
        maxSteps: answerMaxSteps(2),
      })
      return text
    }

    expect(await generate('')).toBe(noAnswerNotice('en'))
    expect(await generate('回答です')).toBe('回答です')
  })
})
