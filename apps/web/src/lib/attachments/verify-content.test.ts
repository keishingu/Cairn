// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readStorageObjectHead, verifiedMimeType } from './verify-content'

const text = (value: string) => new TextEncoder().encode(value)
const bytes = (...values: number[]) => new Uint8Array([...values, ...new Array<number>(16).fill(0)])
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0)
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04)
const OLE = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)
const HEIC = new Uint8Array([0, 0, 0, 24, ...text('ftypheic')])
const MP4 = new Uint8Array([0, 0, 0, 24, ...text('ftypisom')])
const OLD_MOV = new Uint8Array([0, 0, 0, 8, ...text('wide'), 0, 0, 0, 0])
const HTML = text('<html><script>alert(1)</script></html>')
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

describe('verifiedMimeType', () => {
  it.each([
    ['PDF', text('%PDF-1.7'), 'application/pdf'],
    ['先頭に余分なバイトがある PDF', text('\n\n%PDF-1.4'), 'application/pdf'],
    ['docx', ZIP, DOCX],
    ['パスワード付きの docx', OLE, DOCX],
    ['doc', OLE, 'application/msword'],
    ['MP4', MP4, 'video/mp4'],
    ['ftyp の無い古い MOV', OLD_MOV, 'video/quicktime'],
    ['UTF-8 のテキスト', text('こんにちは'), 'text/plain'],
    ['Shift_JIS の CSV', new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x2c, 0x31]), 'text/csv'],
    ['UTF-16 の CSV', new Uint8Array([0xff, 0xfe, 0x61, 0x00]), 'text/csv'],
    ['GIF8 で始まる CSV', text('GIF8,revenue\n123,456\n'), 'text/csv'],
    ['空のテキスト', new Uint8Array(), 'text/plain'],
    ['HEIC', HEIC, 'image/heic'],
  ])('%s を受け付ける', (_label, content, mime) => {
    expect(verifiedMimeType(content, mime)).toBe(mime)
  })

  it('別の対応画像形式は、実際の形式として受け付ける', () => {
    expect(verifiedMimeType(PNG, 'image/jpeg')).toBe('image/png')
  })

  it.each([
    ['HTML を画像', HTML, 'image/png'],
    ['HTML を PDF', HTML, 'application/pdf'],
    ['HTML を xls', HTML, 'application/vnd.ms-excel'],
    ['zip を画像', ZIP, 'image/jpeg'],
    ['画像を docx', JPEG, DOCX],
    ['画像をテキスト', PNG, 'text/plain'],
    ['GIF をテキスト', text('GIF89a!!'), 'text/plain'],
    ['PDF をテキスト', text('%PDF-1.7'), 'text/plain'],
    ['HEIC を動画', HEIC, 'video/mp4'],
    ['許可していない形式', HTML, 'text/html'],
    ['空の PDF', new Uint8Array(), 'application/pdf'],
  ])('%s と偽ったものを拒否する', (_label, content, mime) => {
    expect(verifiedMimeType(content, mime)).toBeNull()
  })
})

describe('readStorageObjectHead', () => {
  const supabase = {
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://storage.example/x' }, error: null }) }) },
  } as unknown as SupabaseClient

  afterEach(() => vi.unstubAllGlobals())

  it('Range が無視されて全体が返っても、先頭だけを読む', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(new Uint8Array(100_000).fill(7)))
    vi.stubGlobal('fetch', fetchMock)
    const head = await readStorageObjectHead(supabase, 'bucket', 'path')
    expect(head).toHaveLength(4096)
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ Range: 'bytes=0-4095' })
  })

  it('空のファイルは空として返し、読めないときは中身を確かめたことにせずエラーにする', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 416 })))
    await expect(readStorageObjectHead(supabase, 'bucket', 'path')).resolves.toHaveLength(0)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('error', { status: 500 })))
    await expect(readStorageObjectHead(supabase, 'bucket', 'path')).rejects.toThrow('HTTP 500')
  })
})
