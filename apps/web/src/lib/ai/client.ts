// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { aiChatModelProvider, type AiChatModel, type AiChatProvider } from '@cairn/shared'
import type { LanguageModelV1 } from 'ai'
import { withAnthropicCompat } from './anthropic-compat-middleware'
import { withConversationCache } from './conversation-cache-middleware'
import { anthropicFetch, withFinalAnswer, type FinalAnswerOptions } from './final-answer-middleware'

// OpenAI 本家の API なので strict にする。compatible（既定）のままだとストリーミングで stream_options.include_usage を
// 送らず使用量が返らないため、/ai の GPT-5 の原価（ai_chat_usage）を記録できない。
export const openai = createOpenAI({
  apiKey: process.env['OPENAI_API_KEY'] ?? '',
  compatibility: 'strict',
})

export const anthropic = createAnthropic({
  apiKey: process.env['ANTHROPIC_API_KEY'] ?? '',
  fetch: anthropicFetch,
})

export const EMBEDDING_MODEL = 'text-embedding-3-small'

// AI PMO Phase 2 の通知文生成に使う固定モデル（ワークスペース設定では選ばせない）。
export const NUDGE_COPY_MODEL = 'claude-haiku-5-5'

const API_KEY_ENV: Record<AiChatProvider, 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY'> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
}

// 選択中モデルのプロバイダーに必要な API キーの環境変数名。別プロバイダーへ黙って切り替えないため、
// 呼び出し側は未設定ならこの名前を含むエラーを返す。
export function apiKeyEnvForChatModel(model: AiChatModel): 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY' {
  return API_KEY_ENV[aiChatModelProvider(model)]
}

// 1依頼ごとに作り、上限に達しても回答を書いて終わるようにする（maxSteps は answerMaxSteps() で渡す）。
export function chatLanguageModel(model: AiChatModel, finalAnswer: FinalAnswerOptions): LanguageModelV1 {
  if (aiChatModelProvider(model) === 'openai') return withFinalAnswer(openai(model), finalAnswer)
  // 複数ステップの tool ループ（/ai とスキルのドライラン）向け。履歴と tool 結果をキャッシュさせる。
  // 回答の指示を足した後の末尾にキャッシュ境界を置くため、withFinalAnswer を外側にする
  return withFinalAnswer(withConversationCache(withAnthropicCompat(anthropic(model))), finalAnswer)
}

// 通知文生成は Anthropic のみを使う。未設定のまま呼ぶと空のキーで 401 になり原因が分かりにくいため、
// 呼び出し前に設定名を含むエラーで止める。
export function nudgeCopyLanguageModel(): LanguageModelV1 {
  if (!process.env['ANTHROPIC_API_KEY']) {
    throw new Error('ANTHROPIC_API_KEY が設定されていません')
  }
  return withAnthropicCompat(anthropic(NUDGE_COPY_MODEL))
}
