// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import { useEffect, useRef, useState } from 'react'
import type { Message } from 'ai'
import { useT } from '@/components/locale-provider'

// 回答を待つ間に「いま何をしているか」と「ここまでに何を調べたか」を出す。
// 調べ物の1回はすぐ終わり、待ち時間の多くは AI が考えている時間なので、いまの動作だけでなく調べた数も残す。

type Activity = 'projects' | 'chats' | 'files' | 'members' | 'web' | 'drafts' | 'other'

const TOOL_ACTIVITY: Record<string, Activity> = {
  list_projects: 'projects',
  list_project_tasks: 'projects',
  get_project_risk_snapshot: 'projects',
  search_channel_messages: 'chats',
  list_channels: 'chats',
  read_channel_messages: 'chats',
  search_workspace_documents: 'files',
  read_file: 'files',
  list_project_roles: 'members',
  get_project_members: 'members',
  list_members: 'members',
  get_member_history: 'members',
  webSearch: 'web',
}

const CURRENT_LABEL: Record<Activity, string> = {
  projects: 'Checking projects and tasks…',
  chats: 'Reading chats…',
  files: 'Reading documents…',
  members: 'Checking members…',
  web: 'Searching the web…',
  drafts: 'Drafting a proposal…',
  other: 'Looking things up…',
}

// 同じ種類でも「探す」と「読む」は別の動作として見せる
const SEARCH_LABEL: Record<string, string> = {
  search_channel_messages: 'Searching chats…',
  search_workspace_documents: 'Searching documents…',
}

const DONE_LABEL: Record<Activity, string> = {
  projects: 'Projects and tasks',
  chats: 'Chats',
  files: 'Files',
  members: 'Members',
  web: 'Web',
  drafts: 'Proposals',
  other: 'Other',
}

function activityOf(toolName: string): Activity {
  return toolName.startsWith('propose_') ? 'drafts' : (TOOL_ACTIVITY[toolName] ?? 'other')
}

// 調べ終えて次を考えている間の文言。待ち時間の大半がここなので、往復のたびに変えて止まって見えないようにする
function thinkingLabel(rounds: number): string {
  if (rounds === 0) return 'Thinking…'
  if (rounds === 1) return 'Going over the findings…'
  return rounds % 2 === 0 ? 'Digging deeper…' : 'Cross-checking the findings…'
}

// 往復の数 = 調べ物を含むステップの数（1ステップで複数を同時に調べても1往復）
function countRounds(parts: NonNullable<Message['parts']>): number {
  let rounds = 0
  let counted = false
  for (const part of parts) {
    if (part.type === 'step-start') counted = false
    else if (part.type === 'tool-invocation' && !counted) {
      rounds += 1
      counted = true
    }
  }
  return rounds
}

const MIN_LABEL_MS = 1000

// 調べ物は一瞬で終わることが多く、そのまま出すと読めないまま切り替わるため、1つの文言を最低1秒は見せる
function useReadableLabel(label: string): string {
  const [shown, setShown] = useState(label)
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = Date.now()
  }, [shown])
  useEffect(() => {
    if (label === shown) return
    const timer = setTimeout(() => setShown(label), Math.max(0, MIN_LABEL_MS - (Date.now() - shownAt.current)))
    return () => clearTimeout(timer)
  }, [label, shown])
  return shown
}

export function AiProgress({ message, stopping = false, waiting = false }: {
  message: Message | undefined
  stopping?: boolean
  /** 通信が切れ、サーバーが作り続けている回答を待っている（いまの動作は分からない） */
  waiting?: boolean
}) {
  const t = useT()
  const parts = message?.role === 'assistant' ? (message.parts ?? []) : []
  const tools = parts.flatMap(part => (part.type === 'tool-invocation' ? [part.toolInvocation] : []))
  const running = tools.findLast(tool => tool.state !== 'result')
  const lastPart = parts.at(-1)
  const readableLabel = useReadableLabel(
    running ? (SEARCH_LABEL[running.toolName] ?? CURRENT_LABEL[activityOf(running.toolName)])
      : lastPart?.type === 'text' && lastPart.text ? (tools.length > 0 ? 'Putting the results together…' : 'Writing…')
        : thinkingLabel(countRounds(parts)),
  )
  const label = stopping ? 'Stopping…' : waiting ? 'Waiting for the rest of the answer…' : readableLabel

  const counts = new Map<Activity, number>()
  for (const tool of tools) {
    if (tool.state !== 'result') continue
    const activity = activityOf(tool.toolName)
    counts.set(activity, (counts.get(activity) ?? 0) + 1)
  }

  return (
    <div role="status" style={{ minWidth: 0, paddingTop: 6, color: 'var(--text-3)', fontSize: 'var(--fs-md)' }}>
      <div>
        {/* 文末の「…」は動く点に置き換える。文字を書き換えず表示だけ切り替え、読み上げと行幅を揺らさない */}
        <span>{t(label).replace(/…$/, '')}</span>
        <span className="progress-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span>
      </div>
      {counts.size > 0 && (
        <div style={{ marginTop: 4, fontSize: 'var(--fs-xs)', color: 'var(--text-4)' }}>
          {t('Checked so far: {items}', {
            items: [...counts].map(([activity, count]) => `${t(DONE_LABEL[activity])} ${count}`).join(' · '),
          })}
        </div>
      )}
    </div>
  )
}
