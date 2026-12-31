// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const DEV_USER_ID = '00000000-0000-0000-0000-000000000001'
const DEV_WORKSPACE_ID = '10000000-0000-0000-0000-000000000001'
const CHANNEL_ID = '20000000-0000-0000-0000-000000000001'

const {
  mockGetAuthContext,
  mockRequireChannelAccess,
  mockResolveUploadEntitlements,
  mockList,
  mockRemove,
  mockIsIndexable,
  mockInngestSend,
  mockCreateThumbnailFromStorage,
  mockIsBillingEnabled,
  mockInsertValues,
  mockInsertReturning,
  mockRecordStorageUsageDelta,
  mockSelectLimit,
  mockTransactionSelectLimit,
  mockTransactionExecute,
  mockDeleteWhere,
  mockHasAttachmentUploadRequestSchema,
  mockStorageFrom,
  mockReadHead,
} = vi.hoisted(() => ({
  mockReadHead: vi.fn(),
  mockStorageFrom: vi.fn(),
  mockGetAuthContext: vi.fn(),
  mockRequireChannelAccess: vi.fn(),
  mockResolveUploadEntitlements: vi.fn(),
  mockList: vi.fn(),
  mockRemove: vi.fn().mockResolvedValue({ error: null }),
  mockIsIndexable: vi.fn(),
  mockInngestSend: vi.fn().mockResolvedValue(undefined),
  mockCreateThumbnailFromStorage: vi.fn(),
  mockIsBillingEnabled: vi.fn(() => false),
  mockRecordStorageUsageDelta: vi.fn().mockResolvedValue(undefined),
  mockSelectLimit: vi.fn(),
  mockInsertReturning: vi.fn(),
  mockTransactionSelectLimit: vi.fn(),
  mockTransactionExecute: vi.fn().mockResolvedValue({
    rows: [
      {
        id: 'upload-1',
        expires_at: new Date('2099-01-01T00:00:00Z'),
        finalized_at: null,
        file_id: null,
      },
    ],
  }),
  mockDeleteWhere: vi.fn().mockResolvedValue(undefined),
  mockHasAttachmentUploadRequestSchema: vi.fn().mockResolvedValue(true),
  mockInsertValues: vi.fn((v: Record<string, unknown>) => ({
    onConflictDoNothing: () => ({ returning: () => mockInsertReturning(v) }),
  })),
}))

vi.mock('@/lib/get-auth-context', () => ({ getAuthContext: mockGetAuthContext }))
vi.mock('@/lib/permissions', () => ({ requireChannelAccess: mockRequireChannelAccess }))
vi.mock('@/lib/billing/entitlements', () => ({
  resolveUploadEntitlements: mockResolveUploadEntitlements,
}))
vi.mock('@/lib/billing/is-billing-enabled', () => ({ isBillingEnabled: mockIsBillingEnabled }))
vi.mock('@/lib/billing/storage-rent', () => ({
  settleWorkspaceStorageRent: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => ({
    storage: {
      from: (bucket: string) => {
        mockStorageFrom(bucket)
        return { list: mockList, remove: mockRemove }
      },
    },
  }),
}))
vi.mock('@/lib/attachments/verify-content', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/attachments/verify-content')>()),
  readStorageObjectHead: mockReadHead,
}))
vi.mock('@/lib/ai/extract-text', () => ({ isIndexable: mockIsIndexable }))
vi.mock('@/lib/attachments/thumbnail', () => ({
  ATTACHMENTS_BUCKET: 'chat-attachments',
  createThumbnailFromStorage: mockCreateThumbnailFromStorage,
}))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: mockInngestSend } }))
vi.mock('@/lib/billing/storage-usage', () => ({
  recordStorageUsageDelta: mockRecordStorageUsageDelta,
}))
vi.mock('@/lib/uploads/schema-readiness', () => ({
  hasAttachmentUploadRequestSchema: mockHasAttachmentUploadRequestSchema,
}))
vi.mock('@cairn/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: mockSelectLimit,
        }),
      }),
    }),
    insert: () => ({
      values: mockInsertValues,
    }),
    update: () => ({ set: () => ({ where: vi.fn().mockResolvedValue(undefined) }) }),
    transaction: async (
      callback: (tx: {
        execute: () => Promise<void>
        insert: () => { values: typeof mockInsertValues }
        update: () => { set: () => { where: () => Promise<void> } }
        delete: () => { where: () => Promise<void> }
        select: () => {
          from: () => {
            where: () => {
              for: () => { limit: typeof mockTransactionSelectLimit }
              limit: typeof mockTransactionSelectLimit
            }
          }
        }
      }) => unknown,
    ) =>
      callback({
        execute: mockTransactionExecute,
        insert: () => ({ values: mockInsertValues }),
        update: () => ({ set: () => ({ where: vi.fn().mockResolvedValue(undefined) }) }),
        delete: () => ({ where: mockDeleteWhere }),
        select: () => ({
          from: () => ({
            where: () => {
              const query = {
                for: () => ({ limit: mockTransactionSelectLimit }),
                limit: mockTransactionSelectLimit,
                then: (
                  onfulfilled: (value: unknown) => unknown,
                  onrejected: (reason: unknown) => unknown,
                ) => Promise.resolve(mockTransactionSelectLimit()).then(onfulfilled, onrejected),
              }
              return query
            },
          }),
        }),
      }),
  },
  files: {},
  creditLedger: {},
  subscriptions: {},
  workspaceStorageUsage: {},
  channels: { projectId: 'c.projectId', id: 'c.id' },
  uploadRequests: {},
}))
vi.mock('drizzle-orm', () => ({
  and: vi.fn(() => 'and'),
  eq: vi.fn(() => 'eq'),
  gt: vi.fn(() => 'gt'),
  isNull: vi.fn(() => 'isNull'),
  sql: vi.fn(() => 'sql'),
}))

function post(body: unknown): Request {
  return { json: () => Promise.resolve(body) } as Request
}

// 拡張子どおりの中身。形式を偽るテストだけが別の中身を返す
function contentFor(storagePath: string): Uint8Array {
  const contents: Record<string, number[]> = {
    pdf: [...Buffer.from('%PDF-1.7')],
    docx: [0x50, 0x4b, 0x03, 0x04],
    xls: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
    png: [0x89, 0x50, 0x4e, 0x47],
    mp4: [0, 0, 0, 24, ...Buffer.from('ftypisom')],
  }
  return new Uint8Array(contents[storagePath.split('.').pop()!] ?? [...Buffer.from('a,b')])
}
beforeEach(() => {
  mockReadHead.mockImplementation(async (_supabase, _bucket, storagePath: string) => contentFor(storagePath))
})

function storagePathFor(name: string): string {
  return `${DEV_WORKSPACE_ID}/${CHANNEL_ID}/${DEV_USER_ID}/${name.endsWith('.pdf') ? 'pdf-originals/' : ''}${name}`
}

describe('/api/attachments/finalize のアクセス制御', () => {
  beforeEach(() => {
    mockGetAuthContext.mockResolvedValue({
      ctx: { userId: DEV_USER_ID, workspaceId: DEV_WORKSPACE_ID },
      error: null,
    })
    mockList.mockResolvedValue({ data: [{ name: 'x.pdf', metadata: { size: 100 } }], error: null })
    mockResolveUploadEntitlements.mockResolvedValue({ rights: { canUploadOriginal: true } })
    mockSelectLimit
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'upload-1', fileName: 'x.pdf', mimeType: 'application/pdf' }])
      .mockResolvedValueOnce([{ projectId: null }])
    mockInsertReturning.mockImplementation((values) =>
      Promise.resolve([{ id: 'file-1', ...values }]),
    )
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('アクセス権の無いチャンネルへは登録できない', async () => {
    mockRequireChannelAccess.mockResolvedValue(
      new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
    )

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('x.pdf'),
        fileName: 'x.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
      }),
    )

    expect(res.status).toBe(403)
  })

  it('中身が申告された形式と一致しないファイルは、登録せずに削除する', async () => {
    mockRequireChannelAccess.mockResolvedValue(null)
    mockReadHead.mockResolvedValue(new TextEncoder().encode('<html><script>alert(1)</script></html>'))
    mockTransactionSelectLimit.mockResolvedValueOnce([])

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('x.pdf'),
        fileName: 'x.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
      }),
    )

    expect(res.status).toBe(400)
    expect(mockRemove).toHaveBeenCalledWith([storagePathFor('x.pdf')])
    expect(mockInsertValues).not.toHaveBeenCalled()
  })

  it('他ワークスペースを指す storagePath は拒否する', async () => {
    mockRequireChannelAccess.mockResolvedValue(null)

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: `99999999-0000-0000-0000-000000000009/${CHANNEL_ID}/x.pdf`,
        fileName: 'x.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
      }),
    )

    expect(res.status).toBe(400)
  })

  it('アップロードされたオブジェクトが存在しない場合は拒否する', async () => {
    mockRequireChannelAccess.mockResolvedValue(null)
    mockList.mockResolvedValue({ data: [], error: null })

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('x.pdf'),
        fileName: 'x.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
      }),
    )

    expect(res.status).toBe(400)
  })

  it('清掃と競合してintentが期限切れならファイルを確定しない', async () => {
    mockRequireChannelAccess.mockResolvedValue(null)
    mockTransactionSelectLimit.mockResolvedValue([])
    mockTransactionExecute.mockResolvedValueOnce({
      rows: [
        {
          id: 'upload-1',
          expires_at: new Date('2000-01-01T00:00:00Z'),
          finalized_at: null,
          file_id: null,
        },
      ],
    })

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('x.pdf'),
        fileName: 'x.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
      }),
    )

    expect(res.status).toBe(410)
    expect(mockInsertValues).not.toHaveBeenCalled()
  })

  it('PDFは無料でも5MiBを超えて50MiB以下なら確定できる', async () => {
    mockRequireChannelAccess.mockResolvedValue(null)
    mockResolveUploadEntitlements.mockResolvedValue({ rights: { canUploadLargeFile: false } })
    mockList.mockResolvedValue({
      data: [{ name: 'x.pdf', metadata: { size: 5 * 1024 * 1024 + 1 } }],
      error: null,
    })
    mockTransactionSelectLimit.mockResolvedValue([])

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('x.pdf'),
        fileName: 'x.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
      }),
    )

    expect(res.status).toBe(201)
    expect(mockRemove).not.toHaveBeenCalled()
    expect(mockDeleteWhere).not.toHaveBeenCalled()
    expect(mockInsertValues).toHaveBeenCalled()
  })

  it('支援がなくても50MiBちょうどの非PDFは無料容量の範囲なら確定できる', async () => {
    mockRequireChannelAccess.mockResolvedValue(null)
    mockResolveUploadEntitlements.mockResolvedValue({ rights: { canUploadLargeFile: false } })
    mockSelectLimit
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'upload-1', fileName: 'big.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }])
      .mockResolvedValueOnce([{ projectId: null }])
    mockList.mockResolvedValue({
      data: [{ name: 'big.docx', metadata: { size: 50 * 1024 * 1024 } }],
      error: null,
    })
    mockTransactionSelectLimit.mockResolvedValue([])

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('big.docx'),
        fileName: 'big.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        fileSize: 50 * 1024 * 1024,
      }),
    )

    expect(res.status).toBe(201)
    expect(mockRemove).not.toHaveBeenCalled()
    expect(mockInsertValues).toHaveBeenCalled()
  })

  it('無料容量を超える小容量ファイルは最終確定時に支援なしで拒否する', async () => {
    const { BILLING_CONFIG } = await import('@cairn/core/billing')
    mockIsBillingEnabled.mockReturnValue(true)
    mockRequireChannelAccess.mockResolvedValue(null)
    mockList.mockResolvedValue({ data: [{ name: 'x.pdf', metadata: { size: 100 } }], error: null })
    mockSelectLimit
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'upload-1', fileName: 'x.pdf', mimeType: 'application/pdf' }])
      .mockResolvedValueOnce([{ projectId: null }])
    mockTransactionSelectLimit
      .mockResolvedValueOnce([{ originalBytes: BILLING_CONFIG.freeStorageBytes }])
      .mockResolvedValueOnce([{ balance: '0' }])
      .mockResolvedValueOnce([])

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('x.pdf'),
        fileName: 'x.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
      }),
    )

    expect(res.status).toBe(403)
    expect(mockRemove).toHaveBeenCalledWith([storagePathFor('x.pdf')])
    expect(mockInsertReturning).not.toHaveBeenCalled()
  })
})

describe('/api/attachments/finalize のCSV MIMEタイプ正規化', () => {
  beforeEach(() => {
    mockGetAuthContext.mockResolvedValue({
      ctx: { userId: DEV_USER_ID, workspaceId: DEV_WORKSPACE_ID },
      error: null,
    })
    mockRequireChannelAccess.mockResolvedValue(null)
    mockResolveUploadEntitlements.mockResolvedValue({ rights: { canUploadOriginal: true } })
    mockSelectLimit
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'upload-1', fileName: 'data.csv', mimeType: 'text/csv' }])
      .mockResolvedValueOnce([{ projectId: null }])
    mockIsIndexable.mockReturnValue(true)
    mockCreateThumbnailFromStorage.mockResolvedValue(null)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('拡張子が.csvでブラウザがapplication/vnd.ms-excelと報告した場合、text/csvとして保存・検索インデックス化する', async () => {
    mockList.mockResolvedValue({ data: [{ name: 'data.csv', metadata: { size: 6 } }], error: null })

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('data.csv'),
        fileName: 'data.csv',
        mimeType: 'application/vnd.ms-excel',
        fileSize: 6,
      }),
    )

    expect(res.status).toBe(201)
    const body = (await res.json()) as { mimeType: string; fileSize: number }
    expect(body.mimeType).toBe('text/csv')
    // Storage 上の権威あるサイズを採用する
    expect(body.fileSize).toBe(6)
    expect(mockIsIndexable).toHaveBeenCalledWith('text/csv')
    expect(mockInngestSend).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mimeType: 'text/csv' }),
      }),
    )
  })

  it('拡張子が.xlsのapplication/vnd.ms-excelは正規化せずそのまま扱う', async () => {
    mockSelectLimit.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 'upload-1', fileName: 'data.xls', mimeType: 'application/vnd.ms-excel' },
    ]).mockResolvedValueOnce([{ projectId: null }])
    mockList.mockResolvedValue({ data: [{ name: 'data.xls', metadata: { size: 5 } }], error: null })

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('data.xls'),
        fileName: 'data.xls',
        mimeType: 'application/vnd.ms-excel',
        fileSize: 5,
      }),
    )

    expect(res.status).toBe(201)
    const body = (await res.json()) as { mimeType: string }
    expect(body.mimeType).toBe('application/vnd.ms-excel')
  })

  it('画像ファイルはサムネイルを生成して metadata に保存する', async () => {
    mockSelectLimit.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 'upload-1', fileName: 'image.png', mimeType: 'image/png' },
    ]).mockResolvedValueOnce([{ projectId: null }])
    mockList.mockResolvedValue({
      data: [{ name: 'image.png', metadata: { size: 1000 } }],
      error: null,
    })
    mockIsIndexable.mockReturnValue(false)
    mockCreateThumbnailFromStorage.mockResolvedValue(
      `${DEV_WORKSPACE_ID}/${CHANNEL_ID}/thumb/image.jpg`,
    )

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('image.png'),
        fileName: 'image.png',
        mimeType: 'image/png',
        fileSize: 1000,
      }),
    )

    expect(res.status).toBe(201)
    expect(mockCreateThumbnailFromStorage).toHaveBeenCalledWith(
      expect.any(Object),
      storagePathFor('image.png'),
    )
    expect(mockInsertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { thumbnailPath: `${DEV_WORKSPACE_ID}/${CHANNEL_ID}/thumb/image.jpg` },
      }),
    )
  })

  it('同じstoragePathの再試行は既存ファイルを返し、使用量と索引を重複させない', async () => {
    mockSelectLimit.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 'upload-1', fileName: 'x.pdf', mimeType: 'application/pdf' },
    ]).mockResolvedValueOnce([{ projectId: null }])
    mockList.mockResolvedValue({ data: [{ name: 'x.pdf', metadata: { size: 100 } }], error: null })
    mockIsIndexable.mockReturnValue(true)
    mockInsertReturning.mockResolvedValue([])
    mockTransactionSelectLimit.mockResolvedValue([
      { id: 'file-existing', fileName: 'x.pdf', mimeType: 'application/pdf', fileSize: 100 },
    ])

    const { POST } = await import('./route')
    const res = await POST(
      post({
        channelId: CHANNEL_ID,
        storagePath: storagePathFor('x.pdf'),
        fileName: 'x.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
      }),
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ fileId: 'file-existing' })
    expect(mockRecordStorageUsageDelta).not.toHaveBeenCalled()
    expect(mockInngestSend).not.toHaveBeenCalled()
  })
})

describe('/api/attachments/finalize の実サイズ上限', () => {
  beforeEach(() => {
    mockGetAuthContext.mockResolvedValue({
      ctx: { userId: DEV_USER_ID, workspaceId: DEV_WORKSPACE_ID },
      error: null,
    })
    mockRequireChannelAccess.mockResolvedValue(null)
    mockResolveUploadEntitlements.mockResolvedValue({ rights: { canUploadLargeFile: true } })
    mockIsBillingEnabled.mockReturnValue(false)
    mockSelectLimit
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'upload-1', fileName: 'large.pdf', mimeType: 'application/pdf' }])
      .mockResolvedValueOnce([{ projectId: null }])
    mockTransactionSelectLimit.mockReset().mockResolvedValue([])
    mockInsertReturning.mockImplementation((values) =>
      Promise.resolve([{ id: 'file-1', ...values }]),
    )
    mockIsIndexable.mockReturnValue(false)
    mockCreateThumbnailFromStorage.mockResolvedValue(null)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('Storageの実サイズ50MiBちょうどを確定する', async () => {
    mockResolveUploadEntitlements.mockResolvedValue({ rights: { canUploadLargeFile: false } })
    mockList.mockResolvedValue({
      data: [{ name: 'large.pdf', metadata: { size: 50 * 1024 * 1024 } }],
      error: null,
    })
    const { POST } = await import('./route')
    const res = await POST(post({
      channelId: CHANNEL_ID,
      storagePath: storagePathFor('large.pdf'),
      fileName: 'large.pdf',
      mimeType: 'application/pdf',
      fileSize: 50 * 1024 * 1024,
    }))

    expect(res.status).toBe(201)
    expect((await res.json()).fileSize).toBe(50 * 1024 * 1024)
  })

  it('intentがPDFなのにfinalizeでMIMEを偽装した場合は拒否する', async () => {
    mockSelectLimit.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 'upload-1', fileName: 'large.pdf', mimeType: 'application/pdf' },
    ])
    const { POST } = await import('./route')
    const res = await POST(post({
      channelId: CHANNEL_ID,
      storagePath: storagePathFor('large.pdf'),
      fileName: 'large.pdf',
      mimeType: 'text/plain',
      fileSize: 100,
    }))
    expect(res.status).toBe(400)
    expect(mockList).not.toHaveBeenCalled()
  })

  it('圧縮イベント送信に失敗した場合は原本を保持して再試行可能なエラーを返す', async () => {
    mockList.mockResolvedValue({ data: [{ name: 'large.pdf', metadata: { size: 100 } }], error: null })
    mockInngestSend.mockRejectedValueOnce(new Error('queue unavailable'))
    const { POST } = await import('./route')
    const res = await POST(post({
      channelId: CHANNEL_ID,
      storagePath: storagePathFor('large.pdf'),
      fileName: 'large.pdf',
      mimeType: 'application/pdf',
      fileSize: 100,
    }))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'PDF最適化の開始に失敗しました。再試行してください' })
    expect(mockRemove).not.toHaveBeenCalled()
    expect(mockInsertValues).toHaveBeenCalled()
  })

  it('申告値が上限内でもStorageの実サイズが50MiBを超えたら削除して拒否する', async () => {
    mockList.mockResolvedValue({
      data: [{ name: 'large.pdf', metadata: { size: 50 * 1024 * 1024 + 1 } }],
      error: null,
    })
    const { POST } = await import('./route')
    const res = await POST(post({
      channelId: CHANNEL_ID,
      storagePath: storagePathFor('large.pdf'),
      fileName: 'large.pdf',
      mimeType: 'application/pdf',
      fileSize: 50 * 1024 * 1024,
    }))

    expect(res.status).toBe(400)
    expect(mockRemove).toHaveBeenCalledWith([storagePathFor('large.pdf')])
    expect(mockInsertReturning).not.toHaveBeenCalled()
  })
})

describe('/api/attachments/finalize の動画', () => {
  const videoPath = `${DEV_WORKSPACE_ID}/${CHANNEL_ID}/${DEV_USER_ID}/videos/clip.mp4`

  beforeEach(() => {
    mockGetAuthContext.mockResolvedValue({
      ctx: { userId: DEV_USER_ID, workspaceId: DEV_WORKSPACE_ID },
      error: null,
    })
    mockRequireChannelAccess.mockResolvedValue(null)
    mockIsBillingEnabled.mockReturnValue(true)
    mockList.mockResolvedValue({
      data: [{ name: 'clip.mp4', metadata: { size: 300 * 1024 * 1024 } }],
      error: null,
    })
    mockSelectLimit
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'upload-1', fileName: 'clip.mp4', mimeType: 'video/mp4' }])
      .mockResolvedValueOnce([{ projectId: null }])
    mockInsertReturning.mockImplementation((values) =>
      Promise.resolve([{ id: 'file-1', ...values }]),
    )
  })

  afterEach(() => {
    mockIsBillingEnabled.mockReturnValue(false)
    mockTransactionSelectLimit.mockReset()
    vi.clearAllMocks()
  })

  const body = {
    channelId: CHANNEL_ID,
    storagePath: videoPath,
    fileName: 'clip.mp4',
    mimeType: 'video/mp4',
    fileSize: 300 * 1024 * 1024,
  }

  it('無料容量の範囲内でも、支援者本人でなければ動画を確定せず削除する', async () => {
    mockTransactionSelectLimit
      .mockResolvedValueOnce([{ originalBytes: 0 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ balance: '300' }])

    const { POST } = await import('./route')
    const res = await POST(post(body))

    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'video-upload-entitlement-required' })
    expect(mockRemove).toHaveBeenCalledWith([videoPath])
    expect(mockStorageFrom).toHaveBeenCalledWith('chat-videos')
    expect(mockStorageFrom).not.toHaveBeenCalledWith('chat-attachments')
    expect(mockInsertReturning).not.toHaveBeenCalled()
  })

  it('残高のあるワークスペースの Solo 支援者本人なら 50MiB を超える動画を video として確定する', async () => {
    mockTransactionSelectLimit
      .mockResolvedValueOnce([{ originalBytes: 0 }])
      // Promise.all では支援行の limit() が残高の then() より先に呼ばれる
      .mockResolvedValueOnce([{ id: 'sub-1' }])
      .mockResolvedValueOnce([{ balance: '300' }])

    const { POST } = await import('./route')
    const res = await POST(post(body))

    expect(res.status).toBe(201)
    expect(mockInsertValues).toHaveBeenCalledWith(
      expect.objectContaining({ fileType: 'video', mimeType: 'video/mp4', fileSize: 300 * 1024 * 1024 }),
    )
    expect(mockRemove).not.toHaveBeenCalled()
  })

  it('変換環境があれば動画を pending で登録し、圧縮版の作成を依頼する', async () => {
    vi.stubEnv('VERCEL', '1')
    mockTransactionSelectLimit
      .mockResolvedValueOnce([{ originalBytes: 0 }])
      .mockResolvedValueOnce([{ id: 'sub-1' }])
      .mockResolvedValueOnce([{ balance: '300' }])

    const { POST } = await import('./route')
    const res = await POST(post(body))

    expect(res.status).toBe(201)
    expect(mockInsertValues).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { videoTranscodeStatus: 'pending' } }),
    )
    expect(mockInngestSend).toHaveBeenCalledWith({
      name: 'file/video-transcode-requested',
      data: { fileId: 'file-1', workspaceId: DEV_WORKSPACE_ID },
    })
    vi.unstubAllEnvs()
  })

  it('変換環境のないセルフホストでは状態を持たせず、原本で再生させる', async () => {
    vi.stubEnv('VERCEL', '')
    vi.stubEnv('VERCEL_OIDC_TOKEN', '')
    vi.stubEnv('VERCEL_TOKEN', '')
    mockTransactionSelectLimit
      .mockResolvedValueOnce([{ originalBytes: 0 }])
      .mockResolvedValueOnce([{ id: 'sub-1' }])
      .mockResolvedValueOnce([{ balance: '300' }])

    const { POST } = await import('./route')
    const res = await POST(post(body))

    expect(res.status).toBe(201)
    expect(mockInsertValues).toHaveBeenCalledWith(expect.objectContaining({ metadata: {} }))
    expect(mockInngestSend).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: 'file/video-transcode-requested' }),
    )
    vi.unstubAllEnvs()
  })

  it('圧縮版の依頼に失敗しても動画の登録は成功させる（原本で再生できる）', async () => {
    vi.stubEnv('VERCEL', '1')
    mockInngestSend.mockRejectedValueOnce(new Error('queue unavailable'))
    mockTransactionSelectLimit
      .mockResolvedValueOnce([{ originalBytes: 0 }])
      .mockResolvedValueOnce([{ id: 'sub-1' }])
      .mockResolvedValueOnce([{ balance: '300' }])

    const { POST } = await import('./route')
    const res = await POST(post(body))

    expect(res.status).toBe(201)
    expect(mockRemove).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('Storage の実サイズが 500MiB を超えた動画は削除して拒否する', async () => {
    mockList.mockResolvedValue({
      data: [{ name: 'clip.mp4', metadata: { size: 500 * 1024 * 1024 + 1 } }],
      error: null,
    })
    mockTransactionSelectLimit.mockResolvedValue([])

    const { POST } = await import('./route')
    const res = await POST(post(body))

    expect(res.status).toBe(400)
    expect(mockRemove).toHaveBeenCalledWith([videoPath])
  })

  it('動画の intent を videos/ 以外のパスで確定しようとしたら拒否する', async () => {
    const { POST } = await import('./route')
    const res = await POST(
      post({ ...body, storagePath: `${DEV_WORKSPACE_ID}/${CHANNEL_ID}/${DEV_USER_ID}/clip.mp4` }),
    )

    expect(res.status).toBe(400)
    expect(mockInsertValues).not.toHaveBeenCalled()
  })
})
