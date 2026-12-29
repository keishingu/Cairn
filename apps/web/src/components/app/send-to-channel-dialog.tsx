// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import React from 'react'
import { workspaceChannelDisplayName } from '@cairn/shared'
import { useT } from '@/components/locale-provider'
import { usePostToChannel, useProjectChannels, useWorkspaceChannels } from '@/lib/chat/client'
import { toast } from '@/lib/toast'
import { TaskDialog } from './task-dialog'
import { useFieldInputStyle, useFieldLabelStyle } from './primitives'

/** 投稿 API（postMessageSchema）の本文の上限 */
const MESSAGE_MAX_LENGTH = 10_000

/** 文章をチャンネルへ投稿する確認ダイアログ。送り先を選び、内容を直してから、利用者本人の投稿として送る。 */
export const SendToChannelDialog = ({ initialContent, onClose }: { initialContent: string; onClose: () => void }) => {
  const t = useT()
  const [channelId, setChannelId] = React.useState('')
  const [content, setContent] = React.useState(initialContent)
  const projects = useProjectChannels()
  const workspace = useWorkspaceChannels()
  const post = usePostToChannel()

  const tooLong = content.length > MESSAGE_MAX_LENGTH
  const errorMessage = post.isError
    ? t('Could not send the message. Please try again.')
    : projects.isError || workspace.isError
      ? t('Could not load the channels')
      : tooLong
        ? t('Shorten the text to {max} characters or fewer (now {count})', { max: MESSAGE_MAX_LENGTH, count: content.length })
        : undefined

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!channelId || !content.trim() || tooLong || post.isPending) return
    post.mutate({ channelId, content }, {
      onSuccess: () => {
        toast.success(t('Sent to the chat'), { action: { label: t('Open'), href: `/chats/${encodeURIComponent(channelId)}` } })
        onClose()
      },
    })
  }

  return (
    <TaskDialog
      icon="send"
      title={t('Send to chat')}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={t('Send')}
      submittingLabel={t('Sending...')}
      isSubmitting={post.isPending}
      submitDisabled={!channelId || !content.trim() || tooLong}
      disableClose={post.isPending}
      {...(errorMessage ? { errorMessage } : {})}
    >
      <SendToChannelFields
        channelId={channelId}
        onChannelChange={setChannelId}
        content={content}
        onContentChange={setContent}
        // アーカイブ済みには新しく投稿させない
        workspaceChannels={(workspace.data ?? []).filter(channel => !channel.archived)}
        projectChannels={(projects.data ?? []).filter(channel => !channel.archived)}
      />
    </TaskDialog>
  )
}

// シート内で描くと入力欄がシートの寸法になるよう、フォームの外枠が配る見た目をここで読む
const SendToChannelFields = ({ channelId, onChannelChange, content, onContentChange, workspaceChannels, projectChannels }: {
  channelId: string
  onChannelChange: (value: string) => void
  content: string
  onContentChange: (value: string) => void
  workspaceChannels: NonNullable<ReturnType<typeof useWorkspaceChannels>['data']>
  projectChannels: NonNullable<ReturnType<typeof useProjectChannels>['data']>
}) => {
  const t = useT()
  const id = React.useId()
  const fieldInputStyle = useFieldInputStyle()
  const labelStyle = useFieldLabelStyle()
  const nameById = new Map(workspaceChannels.map(channel => [channel.id, workspaceChannelDisplayName(channel.name, false)]))
  // スレッドは名前だけだとどこのものか分からないため、親チャンネルの名前を添える
  const workspaceLabel = (channel: (typeof workspaceChannels)[number]) => {
    const name = workspaceChannelDisplayName(channel.name, channel.parentChannelId !== null)
    const parent = channel.parentChannelId ? nameById.get(channel.parentChannelId) : undefined
    return parent ? `${parent} / ${name}` : name
  }
  const projectLabel = (channel: (typeof projectChannels)[number]) =>
    channel.channelName && channel.channelName !== channel.projectTitle ? `${channel.projectTitle} / ${channel.channelName}` : channel.projectTitle

  return (
    <>
      <div>
        <label htmlFor={`${id}-channel`} style={labelStyle}>{t('Channel')} <span style={{ color: 'var(--red)' }}>*</span></label>
        <select
          id={`${id}-channel`}
          className="form-control"
          value={channelId}
          onChange={event => onChannelChange(event.target.value)}
          required
          style={fieldInputStyle(false)}
        >
          <option value="">{t('Choose a channel')}</option>
          {workspaceChannels.length > 0 && (
            <optgroup label={t('Channel')}>
              {workspaceChannels.map(channel => <option key={channel.id} value={channel.id}>{workspaceLabel(channel)}</option>)}
            </optgroup>
          )}
          {projectChannels.length > 0 && (
            <optgroup label={t('Project')}>
              {projectChannels.map(channel => <option key={channel.channelId} value={channel.channelId}>{projectLabel(channel)}</option>)}
            </optgroup>
          )}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-content`} style={labelStyle}>{t('Message')} <span style={{ color: 'var(--red)' }}>*</span></label>
        <textarea
          id={`${id}-content`}
          className="form-control"
          value={content}
          onChange={event => onContentChange(event.target.value)}
          rows={8}
          style={{ ...fieldInputStyle(false), height: 'auto', paddingTop: 8, paddingBottom: 8, resize: 'vertical', lineHeight: 1.6 }}
        />
        <p style={{ margin: '6px 0 0', fontSize: 'var(--fs-sm)', color: 'var(--text-3)' }}>
          {t('This is posted under your name. Make sure everyone in the channel may see it.')}
        </p>
      </div>
    </>
  )
}
