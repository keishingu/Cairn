'use client'

// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import React from 'react'
import {
  useCreateProfileAttribute,
  useDeleteProfileAttribute,
  useProfileAttributes,
  useUpdateProfileAttribute,
} from '@/hooks/use-profile-attributes'
import { LabelSettings, type LabelSettingsConfig } from './label-settings'

const CONFIG: LabelSettingsConfig = {
  fieldId: 'profile-attribute',
  copy: {
    title: 'Profile attributes',
    description: 'Manage shared labels and colors for members. Attributes are shared across every project in the workspace.',
    add: 'Add attribute',
    list: 'Attribute list',
    name: 'Attribute name',
    placeholder: 'e.g. 3rd year, economics…',
    empty: 'No attributes yet.',
    adminOnly: 'Only admins can add, edit, or delete attributes.',
    deleteTitle: 'Delete attribute',
    deleteMessage: 'Delete "{name}". It is also removed from every member who has it.',
  },
  useLabels: useProfileAttributes,
  useCreate: useCreateProfileAttribute,
  useUpdate: useUpdateProfileAttribute,
  useDelete: useDeleteProfileAttribute,
}

export function ProfileAttributesSettings() {
  return <LabelSettings config={CONFIG} />
}
