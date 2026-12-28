'use client'

// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import React from 'react'
import {
  useCreateProjectTag,
  useDeleteProjectTag,
  useProjectTags,
  useUpdateProjectTag,
} from '@/hooks/use-project-tags'
import { LabelSettings, type LabelSettingsConfig } from './label-settings'

const CONFIG: LabelSettingsConfig = {
  fieldId: 'project-tag',
  copy: {
    title: 'Project tags',
    description: 'Manage tags that show what each project is about. A project can have more than one tag.',
    add: 'Add tag',
    list: 'Tag list',
    name: 'Tag name',
    placeholder: 'e.g. Ice climbing, free climbing…',
    empty: 'No tags yet.',
    adminOnly: 'Only admins can add, edit, or delete tags.',
    deleteTitle: 'Delete tag',
    deleteMessage: 'Delete "{name}". It is also removed from every project that has it.',
  },
  useLabels: useProjectTags,
  useCreate: useCreateProjectTag,
  useUpdate: useUpdateProjectTag,
  useDelete: useDeleteProjectTag,
}

export function ProjectTagsSettings() {
  return <LabelSettings config={CONFIG} />
}
