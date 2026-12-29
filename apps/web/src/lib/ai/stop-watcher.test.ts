// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDataStream, streamText, tool, type LanguageModelV1, type LanguageModelV1StreamPart } from 'ai'
import { z } from 'zod'
import { createStopWatcher, stoppedNotice } from './stop-watcher'

type StepSource = LanguageModelV1StreamPart[] | 'hang-before-response'

/** 各ステップで流す部品を決めたモデル。finish の無いステップは、流し終えた後も生成中のまま止まる */
function fakeModel(steps: StepSource[]) {
  const signals: (AbortSignal | undefined)[] = []
  const model: LanguageModelV1 = {
    specificationVersion: 'v1',
    provider: 'fake',
    modelId: 'fake',
    defaultObjectGenerationMode: undefined,
    doGenerate: () => Promise.reject(new Error('使わない')),
    doStream: async ({ abortSignal }) => {
      const parts = steps[signals.length]!
      signals.push(abortSignal)
      if (parts === 'hang-before-response') {
        return new Promise((_resolve, reject) => {
          abortSignal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        })
      }
      return {
        rawCall: { rawPrompt: null, rawSettings: {} },
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part)
            if (parts.at(-1)?.type === 'finish') controller.close()
          },
        }),
      }
    },
  }
  return { model, signals }
}
const text = (textDelta: string): LanguageModelV1StreamPart => ({ type: 'text-delta', textDelta })
const toolStep: LanguageModelV1StreamPart[] = [
  { type: 'tool-call', toolCallType: 'function', toolCallId: 't1', toolName: 'lookup', args: '{}' },
  { type: 'finish', finishReason: 'tool-calls', usage: { promptTokens: 100, completionTokens: 10 } },
]
const answerStep: LanguageModelV1StreamPart[] = [
  text('最後まで書いた'),
  { type: 'finish', finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } },
]

/** /ai のルートと同じく createDataStream に流し、クライアントへ届く本文と onFinish の内容を返す */
async function run(
  steps: StepSource[],
  isStopRequested: () => Promise<boolean>,
  execute: () => Promise<unknown> = async () => ({ ok: true }),
) {
  const { model, signals } = fakeModel(steps)
  const events: string[] = []
  const onFinish = vi.fn()
  const watcher = createStopWatcher({ isStopRequested, onStop: () => { events.push('stop') }, intervalMs: 20, locale: 'ko' })
  const stream = createDataStream({
    execute: (dataStream) => {
      streamText({
        model: watcher.guardModel(model),
        prompt: '質問',
        tools: watcher.guardTools({ lookup: tool({ parameters: z.object({}), execute }) }),
        maxSteps: 3,
        abortSignal: watcher.abortSignal,
        experimental_transform: watcher.transform,
        onError: () => { events.push('error') },
        onFinish: (event) => {
          watcher.dispose()
          events.push('finish')
          onFinish(event)
        },
      }).mergeIntoDataStream(dataStream)
    },
  })
  let body = ''
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    body += value
  }
  return { body, events, signals, finish: onFinish.mock.calls[0]?.[0] as { text: string; steps: { toolResults: unknown[] }[] } }
}

describe('停止ボタンで生成を止める', () => {
  const rejections: unknown[] = []
  const onRejection = (reason: unknown) => { rejections.push(reason) }
  beforeEach(() => { rejections.length = 0; process.on('unhandledRejection', onRejection) })
  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
    process.off('unhandledRejection', onRejection)
    expect(rejections).toEqual([])
  })

  it('書きかけの回答に注記を付けて正常に終え、onFinish で保存できるようにする', async () => {
    const { body, events, signals, finish } = await run([[text('途中まで')]], async () => true)

    expect(finish.text).toBe('途中まで\n\n---\n(답변을 중지하여 여기까지만 표시됩니다.)')
    // 課金の扱いを決められるよう、onFinish より前に知らせる
    expect(events).toEqual(['stop', 'finish'])
    expect(signals[0]?.aborted).toBe(true)
    // クライアントにはエラー（3:）ではなく終わり（d:）を流す
    expect(body).toMatch(/^d:/m)
    expect(body).not.toMatch(/^3:/m)
  })

  it('調べ物の後、次の応答が返ってくる前でも止まり、調べた結果を残す', async () => {
    const { body, events, finish } = await run([toolStep, 'hang-before-response'], async () => true)

    expect(events).toEqual(['stop', 'finish'])
    expect(finish.steps[0]!.toolResults).toHaveLength(1)
    expect(body).not.toMatch(/^3:/m)
  })

  it('最初の応答が返ってくる前でも止まる', async () => {
    const { events, finish } = await run(['hang-before-response'], async () => true)

    expect(events).toEqual(['stop', 'finish'])
    expect(finish.text).toBe(stoppedNotice('ko'))
  })

  it('調べ物の途中で止めても、後から返った結果や失敗で未処理の例外を出さない', async () => {
    const later = (settle: () => unknown) => () => new Promise((resolve, reject) => setTimeout(() => {
      try { resolve(settle()) } catch (error) { reject(error as Error) }
    }, 50))
    const ok = await run([toolStep], async () => true, later(() => ({ ok: true })))
    const failed = await run([toolStep], async () => true, later(() => { throw new Error('tool failed') }))
    await new Promise((resolve) => setTimeout(resolve, 80))

    expect(ok.events).toEqual(['stop', 'finish'])
    expect(failed.events).toEqual(['stop', 'finish'])
  })

  it('止められていない回答は変えず、終わった後は確認を続けない', async () => {
    const isStopRequested = vi.fn(async () => false)
    const { finish, events } = await run([toolStep, answerStep], isStopRequested)
    const calls = isStopRequested.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 60))

    expect(finish.text).toBe('最後まで書いた')
    expect(events).toEqual(['finish'])
    expect(isStopRequested.mock.calls.length).toBe(calls)
  })

  it('停止の確認に失敗しても回答を止めず、次の確認で止まる', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let calls = 0
    const { events } = await run([[text('途中')]], async () => {
      calls += 1
      if (calls === 1) throw new Error('db down')
      return true
    })
    error.mockRestore()

    expect(calls).toBe(2)
    expect(events).toEqual(['stop', 'finish'])
  })
})
