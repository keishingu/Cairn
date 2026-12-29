// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import React from 'react'
import { useT } from '@/components/locale-provider'
import { useWorkspacePermissions } from '@/hooks/use-current-user'
import { stripMentionsToText } from '@/lib/chat/mentions'
import { taskTitleFromMessage } from '@/lib/tasks/title-from-message'
import { CopyButton } from './copy-button'
import { Icon } from './primitives'
import { SendToChannelDialog } from './send-to-channel-dialog'
import { CreateTaskModal } from './pages/create-task-modal'

// 幅の狭いスマホでも3つが1行に収まるよう、左右の余白を詰める
const BUTTON_STYLE = { padding: '0 8px' }

/** 記法を1回だけ外すと、入れ子（`<@x|<@all>>`）の中身が有効なメンションとして残るため、無くなるまで繰り返す */
function answerText(content: string): string {
  const next = stripMentionsToText(content)
  return next === content ? content.trim() : answerText(next)
}

/** AI の回答の下に並べる操作。投稿・作成は確認の画面を開くだけで、利用者が送るまで何も起きない。 */
export const AiAnswerActions = ({ content }: { content: string }) => {
  const t = useT()
  // 閲覧のみのメンバーは投稿・作成ができないため、コピーだけを出す
  const { canWrite } = useWorkspacePermissions()
  const [dialog, setDialog] = React.useState<'send' | 'task' | null>(null)
  // メンバーの記法（`<@userId|名前>`）のまま渡すと、読めないうえ、投稿したときに相手へ通知が飛ぶ
  const text = answerText(content)
  if (!text) return null
  const close = () => setDialog(null)

  return (
    <div style={{ marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      <CopyButton text={text} style={BUTTON_STYLE}/>
      {canWrite && (
        <>
          <button type="button" className="btn btn-sm" style={BUTTON_STYLE} onClick={() => setDialog('send')}>
            <Icon name="send" size={12}/>{t('Send to chat')}
          </button>
          <button type="button" className="btn btn-sm" style={BUTTON_STYLE} onClick={() => setDialog('task')}>
            <Icon name="check" size={12}/>{t('Make a task')}
          </button>
        </>
      )}
      {dialog === 'send' && <SendToChannelDialog initialContent={text} onClose={close}/>}
      {dialog === 'task' && <CreateTaskModal initialTitle={taskTitleFromMessage(text)} initialDescription={text} onClose={close}/>}
    </div>
  )
}
