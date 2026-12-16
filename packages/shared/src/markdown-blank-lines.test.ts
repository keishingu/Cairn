import { describe, expect, test } from 'vitest'
import type { Root } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { BLANK_LINE_SPACER_TEXT, insertBlankLineSpacers } from './markdown-blank-lines'

function shape(content: string): string[] {
  const tree: Root = fromMarkdown(content, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })
  insertBlankLineSpacers(tree)
  return tree.children.map(node =>
    node.type === 'paragraph' && node.children[0]?.type === 'text' && node.children[0].value === BLANK_LINE_SPACER_TEXT
      ? '(空行)'
      : node.type,
  )
}

describe('insertBlankLineSpacers', () => {
  test('段落の間の空行の数だけ空行の段落を差し込む', () => {
    expect(shape('a\n\nb')).toEqual(['paragraph', '(空行)', 'paragraph'])
    expect(shape('a\n\n\n\nb')).toEqual(['paragraph', '(空行)', '(空行)', '(空行)', 'paragraph'])
  })

  test('空行の無い改行や先頭・末尾の空行には差し込まない', () => {
    expect(shape('a\nb')).toEqual(['paragraph'])
    expect(shape('\n\na\n\n')).toEqual(['paragraph'])
  })

  test('見出し・リスト・コードブロックとの間の空行も保つ', () => {
    expect(shape('# 見出し\n\n\n- a\n- b\n\n```\nx\n\n\ny\n```')).toEqual(['heading', '(空行)', '(空行)', 'list', '(空行)', 'code'])
  })

  test('リスト項目の間には差し込まず、項目の中のブロックの間には差し込む', () => {
    const tree: Root = fromMarkdown('- a\n\n\n- b\n\n  c')
    insertBlankLineSpacers(tree)
    const list = tree.children[0]
    expect(list?.type === 'list' && list.children.map(item => item.children.length)).toEqual([1, 3])
  })
})
