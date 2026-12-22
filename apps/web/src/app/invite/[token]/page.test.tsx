// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, test, vi } from 'vitest'
import { getInviteInfo } from '@/lib/invite-info'
import { generateMetadata } from '../layout'
import InvitePage from './page'

vi.mock('@/lib/invite-info', () => ({ getInviteInfo: vi.fn() }))
vi.mock('@/lib/i18n/request-locale', () => ({ readRequestLocale: async () => ({ locale: 'ja' }) }))
vi.mock('./invite-client', () => ({ default: () => null }))

const params = Promise.resolve({ token: 'example' })

describe('招待ページ', () => {
  test('招待の種類によらず検索結果への掲載を禁止する', async () => {
    expect((await generateMetadata()).robots).toMatchObject({ index: false })
  })

  test('有効な招待は取得した情報を参加画面に渡す', async () => {
    const info = {
      workspaceName: '例', createdByName: '管理者', role: 'member' as const,
      expiresAt: null, projectName: null,
    }
    vi.mocked(getInviteInfo).mockResolvedValueOnce({ status: 200, info })
    const page = await InvitePage({ params })
    expect(getInviteInfo).toHaveBeenCalledWith('example')
    expect(page.props).toMatchObject({ token: 'example', info })
  })

  test.each([
    { status: 404, error: 'Invalid or expired invite' },
    { status: 410, error: 'Invite link has reached its usage limit' },
  ] as const)('招待が使えない場合はページを404にする（API $status）', async result => {
    vi.mocked(getInviteInfo).mockResolvedValueOnce(result)
    await expect(InvitePage({ params })).rejects.toMatchObject({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })
  })

  test('DB障害を期限切れとして扱わない', async () => {
    vi.mocked(getInviteInfo).mockRejectedValueOnce(new Error('DB error'))
    await expect(InvitePage({ params })).rejects.toThrow('DB error')
  })
})
