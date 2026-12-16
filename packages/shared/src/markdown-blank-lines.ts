// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Paragraph, Parent, Root } from 'mdast'

/** 空行1行分の段落の中身。空白（U+0020）だけの行は Markdown では空行になるため、改行しない空白（U+00A0）にする */
export const BLANK_LINE_SPACER_TEXT = ' '

// 空行を描画するブロックの親。list の子（listItem）の間には段落を置けないため含めない
const BLOCK_PARENTS = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition'])

function spacer(): Paragraph {
  return { type: 'paragraph', children: [{ type: 'text', value: BLANK_LINE_SPACER_TEXT }] }
}

/**
 * Markdown は連続する空行を1つの段落区切りにまとめるため、チャットで入れた空行が詰まって見える。
 * 構文木の兄弟ブロックの間にあった空行の数だけ、空行1行分の段落を差し込んで入力どおりの間隔にする。
 * 位置情報（position）を持たないノードの間と、表示されない参照リンクの定義の前後には差し込まない。
 */
export function insertBlankLineSpacers(tree: Root): void {
  visit(tree)
}

function visit(parent: Parent): void {
  for (const child of parent.children) {
    if ('children' in child) visit(child)
  }
  if (!BLOCK_PARENTS.has(parent.type)) return
  const children: Parent['children'] = []
  let previousEndLine: number | undefined
  for (const child of parent.children) {
    // 参照リンクの定義は表示されないため、その前後に空行を出さない
    if (child.type === 'definition') {
      children.push(child)
      previousEndLine = undefined
      continue
    }
    const startLine = child.position?.start.line
    if (previousEndLine !== undefined && startLine !== undefined) {
      const blankLines = startLine - previousEndLine - 1
      for (let i = 0; i < blankLines; i++) children.push(spacer())
    }
    children.push(child)
    previousEndLine = child.position?.end.line
  }
  parent.children = children
}
