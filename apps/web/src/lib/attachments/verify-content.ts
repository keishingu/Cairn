// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SupabaseClient } from '@supabase/supabase-js'
import { sniffMimeType } from '@/lib/attachments'

// ファイルの中身が申告された形式と一致するかを、サーバーで先頭バイトから確かめる。
// 申告（拡張子・MIME）はクライアントが自由に書けるため、許可リストとの照合だけでは防げない。

export const CONTENT_MISMATCH_ERROR = 'ファイルの中身が拡張子の形式と一致しません。正しい形式で保存し直してください'

const HEAD_BYTES = 4096
const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'])
const ZIP_SIGNATURES = [[0x50, 0x4b, 0x03, 0x04]]
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return bytes.length >= offset + signature.length && signature.every((byte, index) => bytes[offset + index] === byte)
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end))
}

function imageMimeType(bytes: Uint8Array): string | null {
  if (ascii(bytes, 4, 8) === 'ftyp' && HEIF_BRANDS.has(ascii(bytes, 8, 12))) return 'image/heic'
  const sniffed = sniffMimeType(bytes)
  return sniffed?.startsWith('image/') ? sniffed : null
}

function isPlainText(bytes: Uint8Array): boolean {
  // Excel の「Unicode テキスト」などの UTF-16 は NUL を含むため、BOM で見分ける
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return true
  if (bytes.includes(0)) return false
  const sniffed = sniffMimeType(bytes)
  // GIF と PDF の先頭は ASCII なので、「GIF8,…」で始まる CSV などを誤って拒否しないよう、ヘッダー全体で見分ける
  if (sniffed === 'image/gif') return !/^GIF8[79]a/.test(ascii(bytes, 0, 6))
  if (sniffed === 'application/pdf') return ascii(bytes, 0, 5) !== '%PDF-'
  return sniffed === null
}

/**
 * 中身から確かめた MIME タイプを返す。申告された形式と一致しなければ null。
 * 画像だけは、別の対応画像形式なら受け付けて実際の形式を返す（.jpg の名前で保存された WebP などが多く、どれも画像として安全に扱える）
 */
export function verifiedMimeType(bytes: Uint8Array, declared: string): string | null {
  if (declared.startsWith('image/')) return imageMimeType(bytes)
  const matches = (() => {
    switch (declared) {
      case 'application/pdf':
        // ヘッダーの前に余分なバイトが入った PDF も、先頭 1024 バイト以内なら開ける
        return ascii(bytes, 0, 1024).includes('%PDF-')
      case 'application/msword':
      case 'application/vnd.ms-excel':
        return startsWith(bytes, OLE_SIGNATURE)
      case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
        // パスワード付きの docx / xlsx / pptx は、暗号化した中身を OLE 形式で包んでいる
        return ZIP_SIGNATURES.some((signature) => startsWith(bytes, signature)) || startsWith(bytes, OLE_SIGNATURE)
      case 'video/mp4':
      case 'video/quicktime': {
        if (imageMimeType(bytes) !== null) return false
        // 古い MOV は ftyp を持たず、moov などから始まる
        const box = ascii(bytes, 4, 8)
        return box === 'ftyp' || (declared === 'video/quicktime' && ['moov', 'mdat', 'wide', 'free', 'skip'].includes(box))
      }
      case 'video/webm':
        return sniffMimeType(bytes) === 'video/webm'
      case 'text/plain':
      case 'text/markdown':
      case 'text/csv':
        return isPlainText(bytes)
      default:
        return false
    }
  })()
  return matches ? declared : null
}

/** Storage のオブジェクトの先頭だけを読む。最大 500MiB の動画があるため、全体はダウンロードしない */
export async function readStorageObjectHead(
  supabase: SupabaseClient,
  bucket: string,
  storagePath: string,
): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(storagePath, 60)
  if (error || !data) throw new Error(`Failed to sign uploaded object: ${error?.message ?? 'no data'}`)
  const response = await fetch(data.signedUrl, {
    headers: { Range: `bytes=0-${HEAD_BYTES - 1}` },
    cache: 'no-store',
  })
  // 空のファイルは範囲を返せず 416 になる
  if (response.status === 416) return new Uint8Array()
  if (!response.ok || !response.body) throw new Error(`Failed to read uploaded object: HTTP ${response.status}`)
  // Range が無視されて全体が返っても、先頭だけ読んで打ち切る
  const reader = response.body.getReader()
  const head = new Uint8Array(HEAD_BYTES)
  let length = 0
  while (length < HEAD_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    const chunk = value.subarray(0, HEAD_BYTES - length)
    head.set(chunk, length)
    length += chunk.length
  }
  await reader.cancel()
  return head.subarray(0, length)
}
