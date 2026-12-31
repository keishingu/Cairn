// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/get-auth-context'
import { buildOAuthUrl } from '@/lib/google-calendar-api'
import { GCAL_STATE_COOKIE } from '@/lib/google-calendar-state-cookie'
import { SECURE_COOKIES } from '@cairn/shared'

export async function GET() {
  const { error } = await getAuthContext({ allowViewer: true })
  if (error) return error

  if (!process.env['GOOGLE_CALENDAR_CLIENT_ID'] || !process.env['GOOGLE_CALENDAR_REDIRECT_URI']) {
    return NextResponse.json({ error: 'Google Calendar integration is not configured' }, { status: 503 })
  }

  const state = crypto.randomUUID()
  const url = buildOAuthUrl(state)

  const res = NextResponse.json({ url })
  res.cookies.set(GCAL_STATE_COOKIE, state, {
    httpOnly: true,
    secure: SECURE_COOKIES,
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })
  return res
}
