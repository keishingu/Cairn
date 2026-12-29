'use client'

import React from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useFieldInputStyle, useFieldLabelStyle } from '../primitives'
import { useT } from '@/components/locale-provider'
import { TaskDialog } from '../task-dialog'
import { TaskFormFields } from '../task-form-fields'
import type { TaskDto } from '@/app/api/tasks/route'
import type { ProjectDto } from '@/app/api/projects/route'
import { fetchWithAuth } from '@/lib/fetch-with-auth'
import { useWorkspacePermissions } from '@/hooks/use-current-user'

interface CreateTaskModalProps {
  onClose: () => void
  channel?: CreateTaskChannel
  initialTitle?: string
  /** 渡したときだけ説明の欄を出す（AI の回答からタスクを作るとき） */
  initialDescription?: string
}

/** タスク作成 API（createTaskSchema）の説明の上限 */
const TASK_DESCRIPTION_MAX_LENGTH = 10_000

export type CreateTaskChannel = { id: string; name: string; isPrivate: boolean }

export const CreateTaskModal = ({ onClose, channel, initialTitle = '', initialDescription }: CreateTaskModalProps) => {
  const t = useT()
  const projectSelectId = React.useId()
  const queryClient = useQueryClient()
  const [title, setTitle] = React.useState(initialTitle)
  const [description, setDescription] = React.useState(initialDescription ?? '')
  const [projectId, setProjectId] = React.useState('')
  const [priority, setPriority] = React.useState<TaskDto['priority']>('medium')
  const [dueDate, setDueDate] = React.useState('')
  const [assigneeId, setAssigneeId] = React.useState<string | null>(null)
  // ゲストは member 以上でないとプロジェクト未所属タスクを作成できない（サーバが 403）。
  // そのためゲストにはプロジェクト選択を必須にし、「プロジェクトなし」を出さない。
  const { isGuest } = useWorkspacePermissions()

  const { data: projects = [] } = useQuery<ProjectDto[]>({
    queryKey: ['projects'],
    queryFn: () => fetchWithAuth('/api/projects').then(r => r.json()),
    enabled: !channel,
  })

  const mutation = useMutation({
    mutationFn: async (data: { title: string; description?: string; projectId?: string; channelId?: string; priority: string; dueDate?: string; assigneeId?: string }) => {
      const res = await fetchWithAuth('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!res.ok) throw new Error('Failed to create task')
      return res.json() as Promise<TaskDto>
    },
    onSuccess: (newTask) => {
      queryClient.setQueryData<TaskDto[]>(['tasks'], old => old ? [newTask, ...old] : [newTask])
      if (channel) {
        queryClient.setQueryData<TaskDto[]>(['tasks', 'channel', channel.id], old => old ? [newTask, ...old] : [newTask])
      }
      onClose()
    },
  })

  const descriptionTooLong = description.length > TASK_DESCRIPTION_MAX_LENGTH

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || descriptionTooLong) return
    mutation.mutate({
      title: title.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(channel ? { channelId: channel.id } : projectId ? { projectId } : {}),
      priority,
      ...(dueDate ? { dueDate } : {}),
      ...(assigneeId ? { assigneeId } : {}),
    })
  }

  const errorMessage = mutation.isError ? t('Could not create the task. Please try again.') : descriptionTooLong
    ? t('Shorten the text to {max} characters or fewer (now {count})', { max: TASK_DESCRIPTION_MAX_LENGTH, count: description.length })
    : undefined

  return (
    <TaskDialog
      title={t('Add a task')}
      {...(channel ? { subtitle: channel.name } : {})}
      onClose={onClose}
      onSubmit={handleSubmit}
      submitLabel={t('Add')}
      submittingLabel={t('Adding...')}
      isSubmitting={mutation.isPending}
      submitDisabled={!title.trim() || descriptionTooLong || (!channel && isGuest && !projectId)}
      disableClose={mutation.isPending}
      {...(errorMessage ? { errorMessage } : {})}
    >
      <TaskFormFields
        title={title}
        onTitleChange={setTitle}
        priority={priority}
        onPriorityChange={setPriority}
        dueDate={dueDate}
        onDueDateChange={setDueDate}
        assigneeId={assigneeId}
        onAssigneeChange={setAssigneeId}
        assigneeProjectId={channel ? null : projectId || null}
        assigneeChannelId={channel?.id ?? null}
        assigneeChannelIsPrivate={channel?.isPrivate ?? false}
        titlePlaceholder={t('Enter a task name...')}
        afterTitle={channel ? null : (
          <ProjectSelectField id={projectSelectId} value={projectId} onChange={setProjectId} projects={projects} isGuest={isGuest}/>
        )}
      />
      {initialDescription !== undefined && <DescriptionField value={description} onChange={setDescription}/>}
    </TaskDialog>
  )
}

const DescriptionField = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => {
  const t = useT()
  const id = React.useId()
  const fieldInputStyle = useFieldInputStyle()
  const labelStyle = useFieldLabelStyle()
  return (
    <div>
      <label htmlFor={id} style={labelStyle}>{t('Task description')}</label>
      <textarea
        id={id}
        className="form-control"
        value={value}
        onChange={e => onChange(e.target.value)}
        rows={6}
        style={{ ...fieldInputStyle(false), height: 'auto', paddingTop: 8, paddingBottom: 8, resize: 'vertical', lineHeight: 1.6 }}
      />
    </div>
  )
}

// シート内で描くと入力欄がシートの寸法になるよう、フォームの外枠が配る見た目をここで読む
const ProjectSelectField = ({ id, value, onChange, projects, isGuest }: {
  id: string
  value: string
  onChange: (value: string) => void
  projects: ProjectDto[]
  isGuest: boolean
}) => {
  const t = useT()
  const fieldInputStyle = useFieldInputStyle()
  const labelStyle = useFieldLabelStyle()
  return (
    <div>
      <label htmlFor={id} style={labelStyle}>
        {t('Projects')}{' '}
        {isGuest
          ? <span style={{ color: 'var(--red)' }}>*</span>
          : <span style={{ fontWeight: 500, color: 'var(--text-4)' }}>{t('(Optional)')}</span>}
      </label>
      <select
        id={id}
        className="form-control"
        value={value}
        onChange={e => onChange(e.target.value)}
        required={isGuest}
        style={{ ...fieldInputStyle(false), color: value ? 'var(--text)' : 'var(--text-4)' }}
      >
        {/* ゲストはプロジェクト未所属タスクを作成できないため「プロジェクトなし」を出さない */}
        <option value="" disabled={isGuest}>{isGuest ? t('Select a project...') : t('No project')}</option>
        {projects.map(p => (
          <option key={p.id} value={p.id}>{p.title}</option>
        ))}
      </select>
    </div>
  )
}
