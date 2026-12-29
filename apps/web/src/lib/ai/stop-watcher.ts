// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { translate, type AppLocale } from '@cairn/shared'
import type { LanguageModelV1, TextStreamPart, ToolSet } from 'ai'

// 停止ボタンで回答の生成を止める。停止の依頼は別のインスタンスに届くことがあるため、DB に書かれた印を生成側が読みに行く。
//
// abortSignal だけで止めると AI SDK v4 はストリームをエラーにして onFinish を呼ばず、そこまでの回答も保存できない。
// 変換ストリームからステップの終わりと応答の終わりを流して正常に閉じ、通常の回答と同じ経路で保存・課金する。

/** 止めた回答の末尾に付ける注記。回答と一緒に保存されるので、依頼したときの表示言語で書く */
export const stoppedNotice = (locale: AppLocale) => `\n\n---\n${translate(locale, '(You stopped this answer, so it ends here.)')}`

const POLL_INTERVAL_MS = 1_500

export function createStopWatcher({
  isStopRequested,
  onStop,
  locale,
  intervalMs = POLL_INTERVAL_MS,
}: {
  isStopRequested: () => Promise<boolean>
  /** 止めた直後、onFinish より前に呼ぶ */
  onStop: () => void
  locale: AppLocale
  intervalMs?: number
}) {
  const abortController = new AbortController()
  let timer: ReturnType<typeof setTimeout> | null = null
  let done = false
  const dispose = () => {
    done = true
    if (timer) clearTimeout(timer)
  }

  // 止めた後に、待っていたモデルの応答や tool の結果が返ると、AI SDK は閉じたストリームへ書こうとして未処理の例外になる。
  // 止めた後は結果を返さない（誰も待っていないので、そのまま破棄される）
  const dropAfterStop = <T>(pending: PromiseLike<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      pending.then(
        (value) => { if (!abortController.signal.aborted) resolve(value) },
        (error: unknown) => { if (!abortController.signal.aborted) reject(error instanceof Error ? error : new Error(String(error))) },
      )
    })
  const guardModel = (model: LanguageModelV1): LanguageModelV1 =>
    new Proxy(model, {
      get: (target, key) =>
        key === 'doStream'
          ? (options: Parameters<LanguageModelV1['doStream']>[0]) => dropAfterStop(target.doStream(options))
          : (Reflect.get(target, key, target) as unknown),
    })
  const guardTools = <TOOLS extends ToolSet>(tools: TOOLS): TOOLS =>
    Object.fromEntries(
      Object.entries(tools).map(([name, definition]) => {
        const execute = definition.execute
        return [name, execute
          ? { ...definition, execute: (...args: Parameters<typeof execute>) => dropAfterStop(Promise.resolve(execute(...args))) }
          : definition]
      }),
    ) as TOOLS

  const transform = <TOOLS extends ToolSet>({ stopStream }: { tools: TOOLS; stopStream: () => void }) => {
    let stopped = false
    let messageId = ''
    return new TransformStream<TextStreamPart<TOOLS>, TextStreamPart<TOOLS>>({
      start(controller) {
        const stop = () => {
          stopped = true
          dispose()
          onStop()
          // 止めたステップの使用量は届かない。0 とし、課金側で見積もりを下限にする
          const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
          const response = { id: crypto.randomUUID(), timestamp: new Date(), modelId: '' }
          controller.enqueue({ type: 'text-delta', textDelta: stoppedNotice(locale) })
          controller.enqueue({
            type: 'step-finish', messageId, request: {}, warnings: undefined, response, usage,
            finishReason: 'other', providerMetadata: undefined, isContinued: false,
          })
          controller.enqueue({ type: 'finish', finishReason: 'other', usage, providerMetadata: undefined, response })
          stopStream()
          abortController.abort()
        }
        const poll = async () => {
          let requested = false
          try {
            requested = await isStopRequested()
          } catch (err) {
            // 読めなかっただけで回答を止めない。次の確認で止まる
            console.error('[AI chat] failed to check the stop request:', err)
          }
          if (done) return
          if (requested) stop()
          else timer = setTimeout(() => void poll(), intervalMs)
        }
        // 考えている間は何も流れてこないため、受信とは別に確認する
        timer = setTimeout(() => void poll(), intervalMs)
      },
      transform(part, controller) {
        if (stopped) return
        if (part.type === 'step-start') messageId = part.messageId
        // 応答が終わった後に止めて、終わりを二重に流さない
        if (part.type === 'finish') dispose()
        controller.enqueue(part)
      },
      flush: dispose,
    })
  }

  return { abortSignal: abortController.signal, transform, guardModel, guardTools, dispose }
}
