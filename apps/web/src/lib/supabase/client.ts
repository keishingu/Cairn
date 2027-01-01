// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { createBrowserClient } from '@supabase/ssr'
import { fetchWithRetryableAuthRefresh } from '@cairn/shared'
import { sessionCookieOptions } from './session-cookie'

export function createClient() {
  return createBrowserClient(
    process.env['NEXT_PUBLIC_SUPABASE_URL']!,
    process.env['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']!,
    { global: { fetch: fetchWithRetryableAuthRefresh }, cookieOptions: sessionCookieOptions() },
  )
}
