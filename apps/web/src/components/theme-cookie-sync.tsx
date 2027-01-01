'use client'

import { useEffect } from 'react'
import { useTheme } from 'next-themes'
import { serializePreferenceCookie } from '@cairn/shared'

// Syncs the next-themes selection to a cookie so app/manifest.ts can read it server-side.
export function ThemeCookieSync() {
  const { theme } = useTheme()

  useEffect(() => {
    if (theme) {
      document.cookie = serializePreferenceCookie('cairn-theme', theme)
    }
  }, [theme])

  return null
}
