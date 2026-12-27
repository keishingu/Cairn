// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

'use client'

import { useT } from '@/components/locale-provider'
import { useProjectLabel } from '@/lib/use-workspace-settings'
import { SegmentedControl } from './page-toolbar'

export type CreateKind = 'project' | 'milestone'

/** 作成フォームを切り替えても引き継ぐ、共通の入力項目 */
export interface CreateDraft {
  title: string
  description: string
  startDate: string
  endDate: string
}

interface CreateKindSwitchProps {
  value: CreateKind
  onChange: (kind: CreateKind) => void
  disabled: boolean
}

/** カレンダーの日付から作成するときに、プロジェクトとマイルストーンを選ぶ切り替え */
export const CreateKindSwitch = ({ value, onChange, disabled }: CreateKindSwitchProps) => {
  const t = useT()
  const projectLabel = useProjectLabel()
  return (
    <fieldset disabled={disabled} aria-label={t('What to create')} style={{ margin: 0, padding: 0, border: 0, minWidth: 0, display: 'flex' }}>
      <SegmentedControl
        options={[
          { id: 'project', label: projectLabel },
          { id: 'milestone', label: t('Milestone') },
        ]}
        value={value}
        onChange={next => { if (next !== value) onChange(next as CreateKind) }}
      />
    </fieldset>
  )
}
