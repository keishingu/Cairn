'use client'

import React from 'react'
import { Icon } from '../../primitives'
import type { ProjectDto } from '@/app/api/projects/route'
import type { ProjectChannelDto } from '@/app/api/projects/channels/route'
import { findProjectChannelById, useProjectChannels } from '@/lib/chat/client'
import { ChatThread } from '../../chat-thread'
import { useT } from '@/components/locale-provider'

export function filterProjectChatTabChannels(
  channels: ProjectChannelDto[] | undefined,
  projectId: string,
): ProjectChannelDto[] {
  return channels?.filter(channel =>
    channel.projectId === projectId &&
    (channel.milestoneId === null || channel.milestoneCompleted !== true)
  ) ?? []
}

export const ChatTab = ({ project, isMobile }: { project: ProjectDto; isMobile?: boolean }) => {
  const t = useT()
  const { data: projectChannels, isLoading, isError } = useProjectChannels()
  const [selectedChannelId, setSelectedChannelId] = React.useState<string | null>(null)

  const projectScopedChannels = React.useMemo(
    () => filterProjectChatTabChannels(projectChannels, project.id),
    [projectChannels, project.id],
  )

  const generalChannel = React.useMemo(
    () => projectChannels ? findProjectChannelById(projectChannels, project.id) : null,
    [projectChannels, project.id],
  )

  const activeChannel = React.useMemo(() => {
    if (!projectScopedChannels.length) return undefined
    if (selectedChannelId) {
      const selected = projectScopedChannels.find(channel => channel.channelId === selectedChannelId)
      if (selected) return selected
    }
    return generalChannel ?? undefined
  }, [generalChannel, projectScopedChannels, selectedChannelId])

  if (isLoading) {
    return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-4)', fontSize: 'var(--fs-md)' }}>{t('Loading…')}</div>
  }
  if (isError) {
    return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--red-text)', fontSize: 'var(--fs-md)' }}>{t('Could not load channels')}</div>
  }
  if (!activeChannel) {
    return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-4)', fontSize: 'var(--fs-md)' }}>{t('Channel not found')}</div>
  }

  return (
    <>
      <div style={{ padding: '8px 16px', borderBottom: '1px solid var(--divider)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text-2)' }}># {activeChannel.milestoneId ? activeChannel.channelName : activeChannel.projectTitle}</span>
        {projectScopedChannels.length > 1 && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, maxWidth: '100%', overflowX: 'auto' }}>
            {projectScopedChannels.map(channel => {
              const active = channel.channelId === activeChannel.channelId
              return (
                <button
                  key={channel.channelId}
                  type="button"
                  onClick={() => setSelectedChannelId(channel.channelId)}
                  style={{
                    height: 26,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                    borderRadius: 7,
                    background: active ? 'var(--accent-soft)' : 'var(--card)',
                    color: active ? 'var(--accent-text)' : 'var(--text-2)',
                    padding: '0 8px',
                    fontSize: 'var(--fs-sm)',
                    fontWeight: active ? 600 : 500,
                    fontFamily: 'inherit',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Icon name={channel.milestoneId ? 'flag' : 'hash'} size={11}/>
                  {channel.milestoneId ? channel.channelName : 'General'}
                </button>
              )
            })}
          </div>
        )}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--fs-sm)', color: 'var(--text-3)' }}>
          <Icon name="users" size={13}/> {project.memberCount}
        </span>
        <button style={{ border: 'none', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', padding: 4 }}><Icon name="search" size={14}/></button>
        <button style={{ border: 'none', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer', padding: 4 }}><Icon name="more" size={14}/></button>
      </div>
      <ChatThread
        key={activeChannel.channelId}
        channelId={activeChannel.channelId}
        channelName={activeChannel.milestoneId ? activeChannel.channelName : activeChannel.projectTitle}
        compact={true}
        {...(isMobile ? { isMobile: true } : {})}
      />
    </>
  )
}
