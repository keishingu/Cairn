// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import type { Message } from 'ai'
import { useT } from '@/components/locale-provider'
import { TypingDots } from './primitives'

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
  files: 'Looking through files…',
  members: 'Checking members…',
  web: 'Searching the web…',
  drafts: 'Drafting a proposal…',
  other: 'Looking things up…',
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

export function AiProgress({ message, stopping = false }: { message: Message | undefined; stopping?: boolean }) {
  const t = useT()
  const parts = message?.role === 'assistant' ? (message.parts ?? []) : []
  const tools = parts.flatMap(part => (part.type === 'tool-invocation' ? [part.toolInvocation] : []))
  const running = tools.findLast(tool => tool.state !== 'result')
  const lastPart = parts.at(-1)
  const label = stopping ? 'Stopping…' : running
    ? CURRENT_LABEL[activityOf(running.toolName)]
    : lastPart?.type === 'text' && lastPart.text ? 'Writing…' : 'Thinking…'

  const counts = new Map<Activity, number>()
  for (const tool of tools) {
    if (tool.state !== 'result') continue
    const activity = activityOf(tool.toolName)
    counts.set(activity, (counts.get(activity) ?? 0) + 1)
  }

  return (
    <div role="status" style={{ minWidth: 0, paddingTop: 6, color: 'var(--text-3)', fontSize: 'var(--fs-md)' }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <TypingDots/> {t(label)}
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
