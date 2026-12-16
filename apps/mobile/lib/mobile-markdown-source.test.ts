import { describe, expect, test } from 'vitest'
import { insertLineTaskMarkers } from '@cairn/shared'
import { hasHorizontalScrollBlock, isMentionLink, splitMermaidSegments, taskIdFromLink, toEnrichedMarkdown } from './mobile-markdown-source'

const WJ = '⁠'
const NBSP = '\u00a0'
const names: Record<string, string> = { 'user-1': '山田 太郎' }

function convert(content: string) {
  return toEnrichedMarkdown(content, {
    resolveMentionName: (userId, displayName) => names[userId] ?? displayName ?? 'メンバー',
    imageLabel: '画像',
  })
}

const longUrl = 'https://example.com/a/very/long/resource/path/that/exceeds/fifty'
const longLabel = 'https://example.com/a/very/long/resource/path/that…'

describe('toEnrichedMarkdown', () => {
  test('メンションを表示名のリンクに変え、メンション用スキームで識別できる', () => {
    expect(convert('こんにちは <@user-1> さん')).toBe(
      'こんにちは [@山田 太郎](cairn-mention:user-1) さん',
    )
    expect(isMentionLink('cairn-mention:user-1')).toBe(true)
    expect(isMentionLink('https://example.com')).toBe(false)
  })

  test('メンバー一覧にない場合は本文中の表示名、それもなければ既定の名前を使う', () => {
    expect(convert('<@user-2|佐藤>')).toBe('[@佐藤](cairn-mention:user-2)')
    expect(convert('<@user-3>')).toBe('[@メンバー](cairn-mention:user-3)')
  })

  test('表示名に含まれる Markdown 記号はリンク文字列を壊さないようエスケープする', () => {
    expect(convert('<@user-4|a]b*c>')).toBe('[@a\\]b\\*c](cairn-mention:user-4)')
  })

  test('リンク文字列の中のメンションは、リンクの入れ子にならないよう文字として出す', () => {
    expect(convert('[ask <@user-1>](/tasks/1) <@user-1>')).toBe(
      '[ask @山田 太郎](/tasks/1) [@山田 太郎](cairn-mention:user-1)',
    )
    expect(convert('[see `]` <@user-1>](/tasks/1)')).toBe('[see `]` @山田 太郎](/tasks/1)')
    // 参照リンクは表示文字を変えても参照先を保つ
    expect(convert('[ask <@user-1>]\n\n[ask <@user-1>]: /tasks/1')).toBe(
      '[ask @山田 太郎][ask <@user-1>]\n\n[ask <@user-1>]: /tasks/1',
    )
  })

  test('リンクにならない [ やコードの中のメンションは、パーサーの解釈どおりに扱う', () => {
    expect(convert('see arr[0 and <@user-1>')).toBe('see arr\\[0 and [@山田 太郎](cairn-mention:user-1)')
    expect(convert('`<@user-1> a || b`')).toBe('`<@user-1> a || b`')
    expect(convert('```\n<@user-1>\n```\n\n<@user-1>')).toBe(
      '```\n<@user-1>\n```\n\n' + `${NBSP}\n\n[@山田 太郎](cairn-mention:user-1)`,
    )
    // 定義に見える行がコードの中にあれば参照リンクにならず、メンションはリンクになる
    expect(convert('[ask <@user-1>]\n\n```\n[ask <@user-1>]: /tasks/1\n```')).toBe(
      `\\[ask [@山田 太郎](cairn-mention:user-1)]\n\n${NBSP}\n\n` + '```\n[ask <@user-1>]: /tasks/1\n```',
    )
  })

  test('画像は自動取得させず、タップで開くリンクに変える', () => {
    expect(convert('![図](https://example.com/a.png)')).toBe('[図](https://example.com/a.png)')
    expect(convert('![](https://example.com/a.png)')).toBe('[画像](https://example.com/a.png)')
    expect(convert('![図][ref]\n\n[ref]: https://example.com/a.png')).toBe(
      '[図][ref]\n\n[ref]: https://example.com/a.png',
    )
    expect(convert('![][asset]\n\n[asset]: https://example.com/a.png')).toBe(
      '[画像][asset]\n\n[asset]: https://example.com/a.png',
    )
  })

  test('リンク文字列の中の画像は代替テキストだけを残し、外側のリンク先を保つ', () => {
    expect(convert('[see ![alt](https://img.example/x)](https://dest.example)')).toBe(
      '[see alt](https://dest.example)',
    )
    expect(convert('[![](https://img.example/x)](https://dest.example)')).toBe('[画像](https://dest.example)')
    expect(convert('[![alt](img "a)b")](https://dest.example)')).toBe('[alt](https://dest.example)')
    expect(convert('[![a\\]b](img)](https://dest.example)')).toBe('[a\\]b](https://dest.example)')
  })

  test('パーサーとの差異に備え、コードの中を含む本文全体で画像構文と動画を無効にする', () => {
    expect(convert('```\n![x](y)\n```')).toBe(`\`\`\`\n!${WJ}[x](y)\n\`\`\``)
    expect(convert('```\n<video src="https://evil.example/v.mp4">\n```')).toBe(
      `\`\`\`\n<${WJ}video src="https://evil.example/v.mp4">\n\`\`\``,
    )
    // リスト項目内のフェンスは項目の終わりで閉じるため、後ろの画像もリンクになる
    expect(convert('- a\n\n  ```\n![x](https://evil.example/p.png)')).not.toContain('![')
  })

  test('リンク先の ![ は画像の無効化で書き換えず、URL として同じ意味の %21[ にする', () => {
    expect(convert('[artifact](/tasks?query=![x])')).toBe('[artifact](/tasks?query=%21\\[x])')
    expect(convert('[a]\n\n[a]: /tasks?query=![x]')).toBe('[a]\n\n[a]: /tasks?query=%21[x]')
  })

  test('HTML は捨てられないよう文字として出し、自動リンクはそのまま残す', () => {
    expect(convert('<div>本文</div>')).toBe('\\<div>本文\\</div>')
    expect(convert('<VIDEO src="x">')).toBe(`\\<${WJ}VIDEO src="x">`)
    expect(convert('[task](</tasks/123>) <div>')).toBe('[task](/tasks/123) \\<div>')
    expect(convert('<https://example.com> と <a@example.com>')).toBe(
      '<https://example.com> と <a@example.com>',
    )
  })

  test('二重パイプはスポイラーにせず文字として残し、表では空セルとして扱う', () => {
    expect(convert('a || b || c')).toBe('a \\|| b \\|| c')
    expect(convert('| a || b |\n|---|---|---|\n| 1 || 2 |')).toBe(
      '| a |   | b |\n| - | - | - |\n| 1 |   | 2 |',
    )
  })

  test('長い生の URL は Web と同じく50文字で省略し、リンク先は元のまま残す', () => {
    expect(convert(`見て ${longUrl} 。`)).toBe(`見て [${longLabel}](${longUrl}) 。`)
    expect(convert(`<${longUrl}>`)).toBe(`[${longLabel}](${longUrl})`)
    expect(convert(`[${longUrl}](${longUrl})`)).toBe(`[${longLabel}](${longUrl})`)
  })

  test('短い URL・表示名付きリンク・コード内の URL は省略しない', () => {
    expect(convert('https://example.com/a')).toBe('<https://example.com/a>')
    expect(convert(`[資料](${longUrl})`)).toBe(`[資料](${longUrl})`)
    expect(convert(`\`${longUrl}\``)).toBe(`\`${longUrl}\``)
  })

  test('URL の範囲は GFM の自動リンク規則で決まり、強調や括弧を壊さない', () => {
    expect(convert(`**${longUrl}**`)).toBe(`**[${longLabel}](${longUrl})**`)
    expect(convert(`**See ${longUrl}**`)).toBe(`**See [${longLabel}](${longUrl})**`)
    expect(convert(`~~${longUrl}~~`)).toBe(`~~[${longLabel}](${longUrl})~~`)
    expect(convert(`(${longUrl})`)).toBe(`([${longLabel}](${longUrl}))`)
    const paren = 'https://en.wikipedia.org/wiki/Mathematical_analysis_(mathematics)'
    expect(convert(paren)).toBe(
      `[https://en.wikipedia.org/wiki/Mathematical\\_analysi…](${paren.replace(/[()]/g, '\\$&')})`,
    )
  })

  test('改行・見出し・タスクリスト・引用と強調は構文を保って書き戻す', () => {
    expect(convert('1行目\n2行目')).toBe('1行目\n2行目')
    expect(convert('# 見出し\n\n- [ ] todo\n- [x] done')).toBe(`# 見出し\n\n${NBSP}\n\n- [ ] todo\n- [x] done`)
    expect(convert('> 引用 *強調* _斜体_ ~~取消~~')).toBe('> 引用 *強調* *斜体* ~~取消~~')
  })

  test('長文でも短時間で変換する', () => {
    const content = Array.from(
      { length: 150 },
      () => `[a](https://example.com/_x) ](( ${longUrl}_ <@user-1>`,
    ).join(' ')
    const started = performance.now()
    convert(content)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('splitMermaidSegments', () => {
  test('最上位の mermaid コードブロックを図として分け、前後の本文は Markdown のまま残す', () => {
    expect(splitMermaidSegments('前\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n後')).toEqual([
      { type: 'markdown', content: '前\n\n' },
      { type: 'mermaid', definition: 'graph TD\n  A-->B' },
      { type: 'markdown', content: '\n\n後' },
    ])
  })

  test('図がなければ本文全体を1つの Markdown として返し、他の言語のコードは分けない', () => {
    expect(splitMermaidSegments('```ts\nconst a = 1\n```')).toEqual([
      { type: 'markdown', content: '```ts\nconst a = 1\n```' },
    ])
  })

  test('分けた本文どうしで参照リンクが切れないよう、参照定義を各本文に付ける', () => {
    const segments = splitMermaidSegments('[資料][doc]\n\n```Mermaid\ngraph TD\n```\n\n[doc]: https://example.com')
    expect(segments[0]).toEqual({ type: 'markdown', content: '[資料][doc]\n\n\n\n[doc]: https://example.com' })
    expect(segments[1]).toEqual({ type: 'mermaid', definition: 'graph TD' })
  })
})

describe('行末のタスクラベル', () => {
  const tasks = [
    { id: 'task-1', status: 'todo' as const, lineIndex: 1 },
    { id: 'task-2', status: 'done' as const, lineIndex: 3 },
  ]
  function withLabels(content: string, lineTasks = tasks) {
    return toEnrichedMarkdown(insertLineTaskMarkers(content, lineTasks).text, {
      resolveMentionName: (userId, displayName) => names[userId] ?? displayName ?? 'メンバー',
      imageLabel: '画像',
      lineTasks,
      taskLabel: 'タスク',
    })
  }

  test('リスト項目と段落の行末に、タスクを開くリンクを付ける', () => {
    expect(withLabels('前置き\n- 買い出し\n\n段落')).toBe(
      `前置き\n\n- 買い出し [✓ タスク](cairn-task:task-1)\n\n${NBSP}\n\n段落 [☑ タスク](cairn-task-done:task-2)`,
    )
  })

  test('完了したタスクは別のスキームで識別できる', () => {
    const markdown = withLabels('a\nb\nc\nd')
    expect(markdown).toContain('[☑ タスク](cairn-task-done:task-2)')
    expect(markdown).toContain('[✓ タスク](cairn-task:task-1)')
  })

  test('リンクからタスク ID を取り出せる', () => {
    expect(taskIdFromLink('cairn-task:task-1')).toBe('task-1')
    expect(taskIdFromLink('cairn-task-done:task-2')).toBe('task-2')
    expect(taskIdFromLink('https://example.com')).toBeNull()
  })

  test('コードブロックの行には付けず、本文にも目印を残さない', () => {
    const markdown = withLabels('```\ncode\n```', [{ id: 'task-1', status: 'todo', lineIndex: 1 }])
    expect(markdown).not.toContain('cairn-task')
    expect(markdown).not.toMatch(/[\uE000\uE001]/)
  })

  test('lineTasks が無い（行に対応しない）ときは何も付けない', () => {
    expect(withLabels('a\nb', [{ id: 'task-1', status: 'todo', lineIndex: null as unknown as number }])).not.toContain('cairn-task')
  })
})

describe('hasHorizontalScrollBlock', () => {
  test('表とコードブロックを検出する', () => {
    expect(hasHorizontalScrollBlock('| a | b |\n| - | - |\n| 1 | 2 |')).toBe(true)
    expect(hasHorizontalScrollBlock('```ts\nconst a = 1\n```')).toBe(true)
    expect(hasHorizontalScrollBlock('~~~\nconst a = 1\n~~~')).toBe(true)
    expect(hasHorizontalScrollBlock('    const a = 1')).toBe(true)
  })

  test('リストや引用の中の表とコードブロックも検出する', () => {
    expect(hasHorizontalScrollBlock('- 項目\n\n  ```\n  code\n  ```')).toBe(true)
    expect(hasHorizontalScrollBlock('> | a |\n> | - |\n> | 1 |')).toBe(true)
    expect(hasHorizontalScrollBlock('>     very_long_code_line')).toBe(true)
    expect(hasHorizontalScrollBlock('-     very_long_code_line')).toBe(true)
  })

  test('横スクロールにならない本文は検出しない', () => {
    expect(hasHorizontalScrollBlock('ふつうの本文')).toBe(false)
    expect(hasHorizontalScrollBlock('`インライン` と a|b と ~取り消し~')).toBe(false)
    expect(hasHorizontalScrollBlock('```mermaid\ngraph TD\n```')).toBe(false)
  })

  test('リストの中の mermaid はコードブロックとして検出する', () => {
    expect(hasHorizontalScrollBlock('- 図\n\n  ```mermaid\n  graph TD\n  ```')).toBe(true)
  })
})

describe('toEnrichedMarkdown の空行', () => {
  test('入力した空行を詰めず、空行1行ごとに改行しない空白の段落にする', () => {
    expect(convert('a\n\nb')).toBe(`a\n\n${NBSP}\n\nb`)
    expect(convert('a\n\n\n\nb')).toBe(`a\n\n${NBSP}\n\n${NBSP}\n\n${NBSP}\n\nb`)
  })

  test('参照リンクの定義の前後には空行を足さない', () => {
    expect(convert('[a]\n\n[a]: /tasks/1')).toBe('[a]\n\n[a]: /tasks/1')
  })
})
