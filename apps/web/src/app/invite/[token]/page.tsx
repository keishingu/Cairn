// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { notFound } from 'next/navigation'
import { getInviteInfo } from '@/lib/invite-info'
import InviteClient from './invite-client'

export const dynamic = 'force-dynamic'

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const result = await getInviteInfo(token)
  if (result.status !== 200) notFound()

  return <InviteClient key={token} token={token} info={result.info} />
}
