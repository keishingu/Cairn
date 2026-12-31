// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { fetchWithRetryableAuthRefresh } from '@cairn/shared'
import { cookies } from 'next/headers'
import { readSessionCookies, sessionCookieOptions } from './session-cookie'

export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env['NEXT_PUBLIC_SUPABASE_URL']!,
    process.env['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']!,
    {
      global: { fetch: fetchWithRetryableAuthRefresh },
      cookieOptions: sessionCookieOptions(),
      cookies: {
        getAll() {
          return readSessionCookies(cookieStore.getAll())
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            )
          } catch {
            // Server Componentsからの呼び出しでは書き込み不可のため無視
          }
        },
      },
    },
  )
}

export async function createServiceClient() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env['NEXT_PUBLIC_SUPABASE_URL']!,
    process.env['SUPABASE_SERVICE_ROLE_KEY']!,
    {
      global: { fetch: fetchWithRetryableAuthRefresh },
      cookieOptions: sessionCookieOptions(),
      cookies: {
        getAll() {
          return readSessionCookies(cookieStore.getAll())
        },
        setAll() {},
      },
    },
  )
}
