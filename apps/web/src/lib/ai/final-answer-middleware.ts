// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { translate, type AppLocale } from '@cairn/shared'
import {
  wrapLanguageModel,
  type LanguageModelV1,
  type LanguageModelV1Middleware,
  type LanguageModelV1Prompt,
  type LanguageModelV1StreamPart,
} from 'ai'

// 調べ物の多い依頼が、回答を書かないままステップ数や実行時間の上限で終わるのを防ぐ。
//
// AI SDK v4 は maxSteps に達すると、最後のステップが tool 呼び出しでもそのまま正常終了する。回答の無い応答が成功として
// 保存・課金されるため、上限のステップでは「集めた範囲で回答する」指示を tool 結果の後ろに足す。
// - 上限のステップでは tool を使える状態のまま指示だけを足す。tool_choice を変えると Claude の会話部分のキャッシュが外れ、
//   集めた tool 結果をすべて書き込み直す費用がかかるため
// - それでも tool を呼んだときだけ、予備の1ステップを tool_choice none で行い、必ず文章で終わらせる
// 呼び出し側は maxSteps に answerMaxSteps() を渡す（予備の1ステップを含む）。

/** 上限のステップの後に置く、tool を使わせない予備のステップを含めた maxSteps */
export function answerMaxSteps(stepLimit: number): number {
  return stepLimit + 1
}

export const FINAL_ANSWER_INSTRUCTION = `<step-limit>
この依頼で調べられる上限に達しました。これ以上toolを呼ばず、ここまでに集めた情報だけで今すぐ回答を書いてください。
まだ調べていない範囲があれば、回答の最後に具体的に示し、続きを調べるには範囲を絞って送ってほしいと伝えてください。
</step-limit>`

/** 回答の代わりに表示・保存されるので、依頼したときの表示言語で書く */
export const noAnswerNotice = (locale: AppLocale) =>
  translate(locale, '(There was too much to look through, so no answer could be written. Narrow the period or scope and ask again.)')

// @ai-sdk/anthropic v1 は toolChoice none のとき tools ごと送らない。tools が変わるとキャッシュがすべて外れ、履歴に tool
// 呼び出しがあるのに tools が無いリクエストにもなるため、この目印を付けて送り、fetch で tool_choice だけを書き換える
const DISABLE_TOOLS_HEADER = 'x-cairn-disable-tools'

export const anthropicFetch: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers)
  if (!headers.has(DISABLE_TOOLS_HEADER)) return fetch(input, init)
  headers.delete(DISABLE_TOOLS_HEADER)
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>
  return fetch(input, { ...init, headers, body: JSON.stringify({ ...body, tool_choice: { type: 'none' } }) })
}

export interface FinalAnswerOptions {
  /** 調査に使えるステップ数（最後の1つは回答を書くステップ） */
  stepLimit: number
  /** この時刻（ms）を過ぎたら、ステップが残っていても回答を書かせる。実行時間の上限で打ち切られる前に終えるため */
  answerBy?: number
  /** 回答を書けなかったときの案内の言語 */
  locale: AppLocale
}

const isAfterLatestUser = (prompt: LanguageModelV1Prompt) => {
  const latestUser = prompt.findLastIndex((message) => message.role === 'user')
  return (index: number) => index > latestUser
}

/** 回答を書かせる指示で終わっている（このステップの出力が回答になる）か */
const isAnswerStep = (prompt: LanguageModelV1Prompt) => {
  const last = prompt.at(-1)?.content.at(-1)
  return typeof last === 'object' && last.type === 'text' && last.text === FINAL_ANSWER_INSTRUCTION
}

/** 1依頼ごとに作る（時間切れで回答に移ったステップを覚えるため、依頼をまたいで使い回さない） */
export function withFinalAnswer(model: LanguageModelV1, { stepLimit, answerBy, locale }: FinalAnswerOptions): LanguageModelV1 {
  // 回答を書かせ始めたステップ（0始まり）。上限より前に時間切れになると早まる
  let answerStep = stepLimit - 1
  // この依頼で終えたステップ数。呼び出し回数で数えると、AI SDK の再試行で実際より進んでしまうため、送る履歴から求める
  const completedSteps = (prompt: LanguageModelV1Prompt) => {
    const inThisRequest = isAfterLatestUser(prompt)
    return prompt.filter((message, index) => message.role === 'tool' && inThisRequest(index)).length
  }

  const middleware: LanguageModelV1Middleware = {
    middlewareVersion: 'v1',
    transformParams: async ({ params }) => {
      const step = completedSteps(params.prompt)
      if (step > 0 && step < answerStep && answerBy !== undefined && Date.now() >= answerBy) answerStep = step
      if (step < answerStep || step === 0) return params

      // 指示は、回答を書かせ始めた位置から後ろのすべての tool 結果の直後に置く。予備のステップで前の指示を消すと、
      // 履歴の途中が書き換わってキャッシュと Claude の thinking ブロックが無効になる
      const inThisRequest = isAfterLatestUser(params.prompt)
      let toolMessages = 0
      const prompt = params.prompt.flatMap((message, index): LanguageModelV1Prompt => {
        if (message.role !== 'tool' || !inThisRequest(index)) return [message]
        toolMessages += 1
        if (toolMessages < answerStep) return [message]
        return [message, { role: 'user', content: [{ type: 'text', text: FINAL_ANSWER_INSTRUCTION }] }]
      })
      if (step === answerStep) return { ...params, prompt }

      if (model.provider.startsWith('anthropic')) {
        return { ...params, prompt, headers: { ...params.headers, [DISABLE_TOOLS_HEADER]: '1' } }
      }
      return params.mode.type === 'regular'
        ? { ...params, prompt, mode: { ...params.mode, toolChoice: { type: 'none' } } }
        : { ...params, prompt }
    },
    // 回答を書くステップが何も書かずに終わったら、空の回答を成功として見せず、理由を伝える
    wrapGenerate: async ({ doGenerate, params }) => {
      const result = await doGenerate()
      if (!isAnswerStep(params.prompt) || result.text?.trim() || result.toolCalls?.length) return result
      return { ...result, text: noAnswerNotice(locale) }
    },
    wrapStream: async ({ doStream, params }) => {
      const { stream, ...rest } = await doStream()
      if (!isAnswerStep(params.prompt)) return { stream, ...rest }
      let hasOutput = false
      return {
        stream: stream.pipeThrough(
          new TransformStream<LanguageModelV1StreamPart, LanguageModelV1StreamPart>({
            transform(chunk, controller) {
              // error は onError で返金・エラー表示になるので、注記を足さない
              if (chunk.type === 'tool-call' || chunk.type === 'error' || (chunk.type === 'text-delta' && chunk.textDelta.trim())) {
                hasOutput = true
              }
              if (chunk.type === 'finish' && !hasOutput) controller.enqueue({ type: 'text-delta', textDelta: noAnswerNotice(locale) })
              controller.enqueue(chunk)
            },
          }),
        ),
        ...rest,
      }
    },
  }
  return wrapLanguageModel({ model, middleware })
}
