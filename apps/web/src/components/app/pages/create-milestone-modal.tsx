'use client'

import React from 'react'
import { isMilestonePeriodReversed, MILESTONE_PERIOD_ERROR } from '@cairn/shared'
import {
  Field,
  Icon,
  Modal,
  ModalHeader,
  fieldInputStyle,
  fieldTextareaStyle,
  onBlurRing,
  onFocusRing,
  sheetFieldInputStyle,
  sheetFieldLabelStyle,
} from '../primitives'
import { useAppShell } from '../app-shell-context'
import { MobileFormSheet } from '../mobile/form-sheet'
import { DateRangePicker } from '../mobile/date-range-sheet'
import { useCreateProjectMilestone, useProjectMilestones } from '@/hooks/use-project-milestones'
import { useT } from '@/components/locale-provider'
import { useProjectLabel } from '@/lib/use-workspace-settings'
import { CreateKindSwitch, type CreateDraft } from './create-kind-switch'
import { ProjectPicker, type PickableProject } from './project-picker'
import type { MilestoneDto } from '@/app/api/projects/[id]/milestones/route'

interface CreateMilestoneModalProps {
  projectId: string
  projectTitle: string
  onClose: () => void
  onCreated: (milestone: MilestoneDto) => void
  /** モバイルのカレンダーを最初に開く月（プロジェクトの開始日）。未指定なら今月 */
  defaultMonth?: string | null
}

interface CreateMilestoneOnDateModalProps {
  projects: PickableProject[]
  projectsLoading: boolean
  projectsError: boolean
  initialDraft: CreateDraft
  /** 渡すと、プロジェクト作成への切り替えを出す */
  onSwitchToProject?: ((draft: CreateDraft) => void) | undefined
  onClose: () => void
  onCreated: (milestone: MilestoneDto) => void
}

interface EditMilestoneModalProps {
  projectId: string
  projectTitle: string
  milestoneId: string
  onClose: () => void
}

interface MilestoneFormValues {
  title: string
  description: string
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  expectedUpdatedAt?: string | undefined
}

interface MilestoneFormModalProps {
  projectTitle: string
  initialMilestone?: MilestoneDto
  initialDraft?: CreateDraft
  /** 作成先のプロジェクトをフォーム内で選ぶ場合の選択欄。未選択なら送信しない */
  projectField?: { label: string; selected: boolean; render: (props: { id: string; date: string; invalid: boolean }) => React.ReactNode }
  onSwitchToProject?: ((draft: CreateDraft) => void) | undefined
  pending: boolean
  onClose: () => void
  onSubmit: (values: MilestoneFormValues, onError: (message: string) => void) => void
  defaultMonth?: string | null
  onReload?: () => void
  reloadError?: string
  reloading?: boolean
  backgroundError?: string
}

const modalCardStyle: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  maxWidth: 500,
  maxHeight: 'calc(100vh - 48px)',
  background: 'var(--card)',
  borderRadius: 14,
  boxShadow: 'var(--shadow-lg)',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
}

function MilestoneFormModal({ projectTitle, initialMilestone, initialDraft, projectField, onSwitchToProject, pending, onClose, onSubmit, defaultMonth = null, onReload, reloadError, backgroundError, reloading = false }: MilestoneFormModalProps) {
  const t = useT()
  const { isMobile } = useAppShell()
  const editing = initialMilestone != null
  const initialVersion = React.useRef(initialMilestone?.updatedAt)
  const [conflict, setConflict] = React.useState(false)
  const [title, setTitle] = React.useState(initialMilestone?.title ?? initialDraft?.title ?? '')
  const [description, setDescription] = React.useState(initialMilestone?.description ?? initialDraft?.description ?? '')
  const [startDate, setStartDate] = React.useState(initialMilestone?.startDate ?? initialDraft?.startDate ?? '')
  const [endDate, setEndDate] = React.useState(initialMilestone?.endDate ?? initialDraft?.endDate ?? '')
  const [startTime, setStartTime] = React.useState(initialMilestone?.startTime?.slice(0, 5) ?? '')
  const [endTime, setEndTime] = React.useState(initialMilestone?.endTime?.slice(0, 5) ?? '')
  const [titleError, setTitleError] = React.useState('')
  const [projectMissing, setProjectMissing] = React.useState(false)
  const [endDateError, setEndDateError] = React.useState('')
  const titleRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    // モバイルのシートでは自動でフォーカスしない。開くアニメーション中にキーボードが出ると
    // iOS がシートを持ち上げられず、保存ボタンがキーボードの裏に隠れる（入力欄を押した時は持ち上がる）
    if (isMobile) return
    const timer = window.setTimeout(() => {
      // 先にフォーム内の別の欄へ入力し始めていたら奪わない（入力の途中の文字や Enter が名前欄に入ってしまう）
      const active = document.activeElement
      if (active?.matches('input, textarea, select') && titleRef.current?.form?.contains(active)) return
      titleRef.current?.focus()
    }, 80)
    return () => window.clearTimeout(timer)
  }, [isMobile])

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (reloading || pending) return

    let invalid = false
    const missingProject = projectField != null && !projectField.selected
    setProjectMissing(missingProject)
    if (missingProject) invalid = true
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setTitleError(t('Enter a milestone name'))
      invalid = true
    } else if (trimmedTitle.length > 100) {
      setTitleError(t('Enter 100 characters or fewer'))
      invalid = true
    } else {
      setTitleError('')
    }

    if (isMilestonePeriodReversed({ startDate, endDate, startTime, endTime })) {
      setEndDateError(t('End date and time must be on or after the start'))
      invalid = true
    } else {
      setEndDateError('')
    }

    if (invalid) return

    onSubmit({ title: trimmedTitle, description: description.trim(), startDate, endDate, startTime, endTime, expectedUpdatedAt: initialVersion.current }, message => {
      if (message === 'milestone_conflict') { setConflict(true); return }
      setTitleError(message)
    })
  }

  const conflictMessage = conflict && (
    <div role="alert" style={{ color: 'var(--red-text)', padding: '0 20px' }}>
      {t('This milestone was updated by someone else. Reload to continue.')}{' '}
      <button type="button" className="btn" onClick={onReload} disabled={reloading || pending}>{reloading ? t('Loading...') : t('Reload milestone')}</button>
      {reloadError && <div>{reloadError}</div>}
    </div>
  )

  const backgroundErrorMessage = backgroundError && <div role="alert" style={{ color: 'var(--red-text)', padding: '0 20px' }}>{backgroundError}</div>

  const heading = editing ? t('Edit milestone') : t('Create milestone')

  const kindSwitch = onSwitchToProject && (
    <CreateKindSwitch value="milestone" disabled={pending} onChange={() => onSwitchToProject({ title, description, startDate, endDate })}/>
  )
  const projectLabel = projectField?.label
  const showProjectError = projectMissing && projectField != null && !projectField.selected
  const projectError = showProjectError && projectField ? t('Choose the {label} for this milestone', { label: projectField.label }) : ''
  const projectPicker = projectField?.render({ id: 'milestone-project', date: startDate, invalid: showProjectError })

  // モバイルはプロジェクト作成・タスク作成と同じボトムシートで、日程はカレンダーから選ぶ
  if (isMobile) {
    return (
      <MobileFormSheet
        icon="flag"
        title={heading}
        subtitle={projectTitle}
        onClose={onClose}
        onSubmit={handleSubmit}
        submitLabel={editing ? t('Save changes') : t('Create')}
        isSubmitting={pending || reloading}
        submittingLabel={reloading ? t('Loading...') : (editing ? t('Saving…') : t('Creating…'))}
        disableClose={pending || reloading}
      >
        {conflictMessage}
        {backgroundErrorMessage}
        <fieldset disabled={reloading} style={{ display: 'flex', flexDirection: 'column', gap: 18, margin: 0, padding: 0, border: 0, minWidth: 0 }}>
        {kindSwitch}
        {projectPicker && (
          <div>
            <label htmlFor="milestone-project" style={sheetFieldLabelStyle}>
              {projectLabel} <span style={{ color: 'var(--red)' }}>*</span>
            </label>
            {projectPicker}
            {projectError && <div role="alert" style={{ marginTop: 5, fontSize: 'var(--fs-sm)', color: 'var(--red-text)' }}>{projectError}</div>}
          </div>
        )}
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <label htmlFor="milestone-title" style={sheetFieldLabelStyle}>
              {t('Milestone name')} <span style={{ color: 'var(--red)' }}>*</span>
            </label>
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-4)' }}>{title.length}/100</span>
          </div>
          <input
            id="milestone-title"
            ref={titleRef}
            value={title}
            maxLength={100}
            onChange={event => { setTitle(event.target.value); if (titleError) setTitleError('') }}
            placeholder={t('e.g. First release')}
            aria-invalid={!!titleError}
            style={sheetFieldInputStyle(!!titleError)}
          />
          {titleError && <div role="alert" style={{ marginTop: 5, fontSize: 'var(--fs-sm)', color: 'var(--red-text)' }}>{titleError}</div>}
        </div>

        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <label htmlFor="milestone-description" style={sheetFieldLabelStyle}>{t('Description')}</label>
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-4)' }}>{description.length}/1000</span>
          </div>
          <textarea
            id="milestone-description"
            value={description}
            maxLength={1000}
            onChange={event => setDescription(event.target.value)}
            placeholder={t('Describe the outcome or what to check')}
            rows={3}
            style={{ ...sheetFieldInputStyle(false), height: 'auto', padding: '10px 12px', resize: 'none', lineHeight: 1.55 }}
          />
        </div>

        <div>
          <div style={{ ...sheetFieldLabelStyle, marginBottom: 8 }}>{t('Period')}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <DateRangePicker
              value={{ start: startDate || null, end: endDate || null, startTime, endTime }}
              onChange={v => { setStartDate(v.start ?? ''); setEndDate(v.end ?? ''); setStartTime(v.startTime); setEndTime(v.endTime) }}
              withTime
              defaultMonth={defaultMonth}
            />
          </div>
          {endDateError && <div role="alert" style={{ marginTop: 5, fontSize: 'var(--fs-sm)', color: 'var(--red-text)' }}>{endDateError}</div>}
        </div>

        </fieldset>
        {!editing && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--fs-sm)', color: 'var(--text-3)' }}>
            <Icon name="chat" size={12}/>
            {t('A dedicated chat is also created')}
          </div>
        )}
      </MobileFormSheet>
    )
  }

  return (
    <Modal onClose={() => { if (!pending && !reloading) onClose() }} label={heading}>
      <form
        onSubmit={handleSubmit}
        style={modalCardStyle}
      >
        <ModalHeader
          icon="flag"
          title={editing ? t('Edit milestone') : t('Create milestone')}
          subtitle={projectTitle}
          onClose={() => { if (!pending && !reloading) onClose() }}
        />

        {conflictMessage}
        {backgroundErrorMessage}
        <fieldset disabled={reloading} style={{ margin: 0, border: 0, minWidth: 0, padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 18, overflowY: 'auto' }}>
          {kindSwitch}
          {projectPicker && (
            // 候補のボタンを label で包むと、余白のクリックが候補の選択になるため Field は使わない
            <div>
              <label htmlFor="milestone-project" style={{ display: 'block', marginBottom: 6, fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-2)' }}>
                {projectLabel}<span style={{ color: 'var(--red)', marginLeft: 4 }}>*</span>
              </label>
              {projectPicker}
              {projectError && <div role="alert" style={{ marginTop: 5, fontSize: 'var(--fs-sm)', color: 'var(--red-text)' }}>{projectError}</div>}
            </div>
          )}
          <Field label={t('Milestone name')} required error={titleError} hint={`${title.length}/100`} htmlFor="milestone-title">
            <input
              id="milestone-title"
              ref={titleRef}
              value={title}
              maxLength={100}
              onChange={event => { setTitle(event.target.value); if (titleError) setTitleError('') }}
              placeholder={t('e.g. First release')}
              style={fieldInputStyle(!!titleError)}
              onFocus={onFocusRing}
              onBlur={event => onBlurRing(event, !!titleError)}
            />
          </Field>

          <Field label={t('Description')} hint={`${description.length}/1000`} htmlFor="milestone-description">
            <textarea
              id="milestone-description"
              value={description}
              maxLength={1000}
              onChange={event => setDescription(event.target.value)}
              placeholder={t('Describe the outcome or what to check')}
              rows={3}
              style={fieldTextareaStyle(false)}
              onFocus={onFocusRing}
              onBlur={event => onBlurRing(event, false)}
            />
          </Field>

          <fieldset style={{ margin: 0, padding: 0, border: 'none' }}>
            <legend style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-2)', marginBottom: 8 }}>{t('Period')}</legend>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
              <Field label={t('Start date')} htmlFor="milestone-start-date">
                <input
                  id="milestone-start-date"
                  type="date"
                  value={startDate}
                  onChange={event => { setStartDate(event.target.value); if (endDateError) setEndDateError('') }}
                  style={fieldInputStyle(false)}
                  onFocus={onFocusRing}
                  onBlur={event => onBlurRing(event, false)}
                />
              </Field>
              <Field label={t('End date')} error={endDateError} htmlFor="milestone-end-date">
                <input
                  id="milestone-end-date"
                  type="date"
                  value={endDate}
                  onChange={event => { setEndDate(event.target.value); if (endDateError) setEndDateError('') }}
                  style={fieldInputStyle(!!endDateError)}
                  onFocus={onFocusRing}
                  onBlur={event => onBlurRing(event, !!endDateError)}
                />
              </Field>
              <Field label={t('Start time')} htmlFor="milestone-start-time">
                <input
                  id="milestone-start-time"
                  type="time"
                  value={startTime}
                  onChange={event => setStartTime(event.target.value)}
                  style={fieldInputStyle(false)}
                  onFocus={onFocusRing}
                  onBlur={event => onBlurRing(event, false)}
                />
              </Field>
              <Field label={t('End time')} htmlFor="milestone-end-time">
                <input
                  id="milestone-end-time"
                  type="time"
                  value={endTime}
                  onChange={event => setEndTime(event.target.value)}
                  style={fieldInputStyle(false)}
                  onFocus={onFocusRing}
                  onBlur={event => onBlurRing(event, false)}
                />
              </Field>
            </div>
          </fieldset>
        </fieldset>

        <footer style={{ padding: '12px 20px', borderTop: '1px solid var(--divider)', background: 'var(--card-2)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {!editing && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--fs-sm)', color: 'var(--text-3)' }}>
              <Icon name="chat" size={12}/>
              {t('A dedicated chat is also created')}
            </span>
          )}
          <div style={{ flex: 1 }}/>
          <button type="button" className="btn" onClick={onClose} disabled={pending || reloading}>{t('Cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={pending || reloading} style={{ opacity: pending || reloading ? 0.7 : 1 }}>
            {reloading ? t('Loading...') : pending ? (editing ? t('Saving…') : t('Creating…')) : (editing ? t('Save changes') : t('Create'))}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

/** 作成フォームの送信。どの入口から開いても同じ形で作成する */
function useSubmitNewMilestone(projectId: string, onCreated: (milestone: MilestoneDto) => void, onClose: () => void) {
  const t = useT()
  const createMilestone = useCreateProjectMilestone(projectId)
  const submit: MilestoneFormModalProps['onSubmit'] = (values, onError) => createMilestone.mutate(
    {
      title: values.title,
      ...(values.description ? { description: values.description } : {}),
      ...(values.startDate ? { startDate: values.startDate } : {}),
      ...(values.endDate ? { endDate: values.endDate } : {}),
      ...(values.startTime ? { startTime: values.startTime } : {}),
      ...(values.endTime ? { endTime: values.endTime } : {}),
    },
    {
      onSuccess: milestone => {
        onCreated(milestone)
        onClose()
      },
      onError: error => onError(error.message === MILESTONE_PERIOD_ERROR ? t('End date and time must be on or after the start') : error.message),
    },
  )
  return { submit, pending: createMilestone.isPending }
}

export function CreateMilestoneModal({ projectId, projectTitle, onClose, onCreated, defaultMonth = null }: CreateMilestoneModalProps) {
  const { submit, pending } = useSubmitNewMilestone(projectId, onCreated, onClose)

  return (
    <MilestoneFormModal
      projectTitle={projectTitle}
      defaultMonth={defaultMonth}
      pending={pending}
      onClose={onClose}
      onSubmit={submit}
    />
  )
}

/** カレンダーの日付から作成する。プロジェクトが決まっていないため、フォーム内で必ず選ばせる */
export function CreateMilestoneOnDateModal({ projects, projectsLoading, projectsError, initialDraft, onSwitchToProject, onClose, onCreated }: CreateMilestoneOnDateModalProps) {
  const [project, setProject] = React.useState<PickableProject | null>(null)
  const projectLabel = useProjectLabel()
  const { submit, pending } = useSubmitNewMilestone(project?.id ?? '', onCreated, onClose)

  return (
    <MilestoneFormModal
      projectTitle={project?.title ?? ''}
      initialDraft={initialDraft}
      defaultMonth={initialDraft.startDate || null}
      projectField={{
        label: projectLabel,
        selected: project !== null,
        render: ({ id, date, invalid }) => (
          <ProjectPicker
            id={id}
            projects={projects}
            date={date}
            value={project}
            onChange={setProject}
            isLoading={projectsLoading}
            isError={projectsError}
            invalid={invalid}
            disabled={pending}
          />
        ),
      }}
      onSwitchToProject={onSwitchToProject}
      pending={pending}
      onClose={onClose}
      onSubmit={submit}
    />
  )
}

export function EditMilestoneModal({ projectId, projectTitle, milestoneId, onClose }: EditMilestoneModalProps) {
  const t = useT()
  const milestones = useProjectMilestones(projectId)
  const milestone = milestones.data?.find(item => item.id === milestoneId)
  const [formVersion, setFormVersion] = React.useState(0)
  const [reloadError, setReloadError] = React.useState('')
  const [reloading, setReloading] = React.useState(false)
  // キャッシュがあっても、この画面を開いてからの取得成功を待つ。以後の背景取得失敗は入力中のフォームを破棄しない。
  const [initialFetchSucceeded, setInitialFetchSucceeded] = React.useState(false)
  React.useEffect(() => {
    if (milestones.isFetchedAfterMount && !milestones.isError && milestone) setInitialFetchSucceeded(true)
  }, [milestones.isFetchedAfterMount, milestones.isError, milestone])

  if (!initialFetchSucceeded && (!milestones.isFetchedAfterMount || (!milestones.isError && milestone))) {
    return (
      <Modal onClose={onClose} label={t('Edit milestone')}>
        <div style={modalCardStyle}>
          <ModalHeader icon="flag" title={t('Edit milestone')} subtitle={projectTitle} onClose={onClose}/>
          <div style={{ padding: '32px 22px', color: 'var(--text-3)', fontSize: 'var(--fs-md)', textAlign: 'center' }}>{t('Loading...')}</div>
        </div>
      </Modal>
    )
  }

  if (!initialFetchSucceeded || !milestone) {
    return (
      <Modal onClose={onClose} label={t('Edit milestone')}>
        <div style={modalCardStyle}>
          <ModalHeader icon="flag" title={t('Edit milestone')} subtitle={projectTitle} onClose={onClose}/>
          <div style={{ padding: '32px 22px', color: 'var(--danger)', fontSize: 'var(--fs-md)', textAlign: 'center' }}>
            {t('Could not load the milestone')}
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <MilestoneFormModal
      projectTitle={projectTitle}
      key={formVersion}
      initialMilestone={milestone}
      reloadError={reloadError}
      reloading={reloading}
      backgroundError={milestones.isError && !reloadError ? t('Could not load the milestone') : ''}
      onReload={() => {
        if (reloading) return
        setReloadError('')
        setReloading(true)
        void milestones.refetch().then(result => {
          if (result.isSuccess) setFormVersion(version => version + 1)
          else setReloadError(t('Could not load the milestone'))
        }).catch(() => setReloadError(t('Could not load the milestone'))).finally(() => setReloading(false))
      }}
      pending={milestones.patchMutation.isPending}
      onClose={onClose}
      onSubmit={(values, onError) => milestones.patchMutation.mutate(
        {
          id: milestoneId,
          input: {
            title: values.title,
            ...(values.expectedUpdatedAt ? { expectedUpdatedAt: values.expectedUpdatedAt } : {}),
            description: values.description || null,
            startDate: values.startDate || null,
            endDate: values.endDate || null,
            startTime: values.startTime || null,
            endTime: values.endTime || null,
          },
        },
        {
          onSuccess: onClose,
          onError: error => onError(error.message === MILESTONE_PERIOD_ERROR ? t('End date and time must be on or after the start') : error.message),
        },
      )}
    />
  )
}
