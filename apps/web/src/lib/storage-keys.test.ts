import { describe, expect, it, test, vi } from 'vitest'
import { chatDraftKey, clearSignedInStorage, STORAGE_KEYS } from './storage-keys'

describe('STORAGE_KEYS', () => {
  const keys = Object.values(STORAGE_KEYS)

  test('すべてのキーが cairn: プレフィックスで始まる', () => {
    for (const key of keys) {
      expect(key, `"${key}" は cairn: で始まる必要があります`).toMatch(/^cairn:/)
    }
  })

  test('すべてのキーが cairn:<snake_case> 形式に準拠している', () => {
    for (const key of keys) {
      expect(key, `"${key}" は cairn:<snake_case> 形式である必要があります`).toMatch(/^cairn:[a-z][a-z0-9_]*$/)
    }
  })

  test('重複するキー値がない', () => {
    expect(keys.length).toBe(new Set(keys).size)
  })
})

describe('clearSignedInStorage', () => {
  it('下書きと開いていたチャンネルを消し、表示設定は残す', () => {
    localStorage.clear()
    localStorage.setItem(chatDraftKey('c1'), 'secret')
    localStorage.setItem(chatDraftKey('c2'), 'secret')
    localStorage.setItem(STORAGE_KEYS.chat_last_channel_id, 'c1')
    localStorage.setItem(STORAGE_KEYS.accent, 'blue')
    clearSignedInStorage()
    expect(Object.keys(localStorage)).toEqual([STORAGE_KEYS.accent])
  })
  it('保存領域を使えなくても、ログアウトを失敗させない', () => {
    const storage = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => clearSignedInStorage()).not.toThrow()
    expect(log).toHaveBeenCalledOnce()
    storage.mockRestore()
    log.mockRestore()
  })
})
