import type { Parent, PhrasingContent, Root, RootContent, Text } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown, gfmToMarkdown } from 'mdast-util-gfm'
import { toMarkdown } from 'mdast-util-to-markdown'
import { gfm } from 'micromark-extension-gfm'
import { insertBlankLineSpacers, removeLineTaskMarkers, splitLineTaskMarkers } from '@cairn/shared'

// react-native-enriched-markdown はネイティブの md4c でパースするため、JS からパーサーへ
// 規則を足せない。Cairn 固有の表示規則は、Web（react-markdown + remark-gfm）と同じパーサーで
// 構文木にしてから適用し、エスケープ済みの Markdown に戻して md4c に渡す。
// 強調・リンク・URL・コードの範囲は CommonMark / GFM のパーサーが決めるため、手書きで真似しない

export const MENTION_LINK_SCHEME = 'cairn-mention:'

export function isMentionLink(url: string): boolean {
  return url.startsWith(MENTION_LINK_SCHEME)
}

// タスク化した行の行末ラベル。未完了と完了でスタイルを分けるためスキームを分ける（`cairn-task-done:` は `cairn-task:` に前方一致しない）
export const TASK_LINK_SCHEME = 'cairn-task:'
export const TASK_DONE_LINK_SCHEME = 'cairn-task-done:'

export function taskIdFromLink(url: string): string | null {
  if (url.startsWith(TASK_LINK_SCHEME)) return url.slice(TASK_LINK_SCHEME.length)
  if (url.startsWith(TASK_DONE_LINK_SCHEME)) return url.slice(TASK_DONE_LINK_SCHEME.length)
  return null
}

// Web（markdown-content.tsx）と同じく、長い URL は見た目だけ「…」で省略する。リンク先は元のまま
const URL_DISPLAY_MAX = 50

export function truncateUrlForDisplay(url: string): string {
  return url.length > URL_DISPLAY_MAX ? `${url.slice(0, URL_DISPLAY_MAX)}…` : url
}

// Web と同じ構造化メンション。canonical な `<@userId>` と旧形式 `<@userId|displayName>`
const MENTION_PATTERN = /<@([^|>\s]+)(?:\|([^>\n]+))?>/g

// 画像構文を必ず壊すために `!` と `[` の間へ挟む不可視文字（U+2060 WORD JOINER）。
// コードの内側でも見た目は変わらず、バックスラッシュのように文字として表示されない
const IMAGE_BREAK = '⁠'

// 文字を並べる要素（段落・見出し・表のセル・リンクなど）。HTML をここでは文字に、それ以外では段落に変える
const PHRASING_PARENTS = new Set([
  'paragraph',
  'heading',
  'tableCell',
  'emphasis',
  'strong',
  'delete',
  'link',
  'linkReference',
])

type Options = {
  resolveMentionName: (userId: string, displayName: string | undefined) => string
  imageLabel: string
  /** 行末ラベルを出すタスク。本文に差し込まれた目印（insertLineTaskMarkers）の添字がこの配列を指す */
  lineTasks?: readonly { id: string; status: 'todo' | 'in_progress' | 'done' }[]
  /** 行末ラベルの文言（「タスク」） */
  taskLabel?: string
}

function text(value: string): Text {
  return { type: 'text', value }
}

// 本文全体の画像構文の無効化（後段）がリンク先を書き換えないよう、
// リンク先の `![` は URL として同じ意味の `%21[` にしておく
function protectDestination(url: string): string {
  return url.replaceAll('![', '%21[')
}

// テキストの中のメンションを表示名に変える。リンクの中では入れ子のリンクにならないよう文字のまま出す
function splitMentions(value: string, options: Options, inLink: boolean): PhrasingContent[] {
  const result: PhrasingContent[] = []
  let last = 0
  for (const match of value.matchAll(MENTION_PATTERN)) {
    const start = match.index
    if (start > last) result.push(text(value.slice(last, start)))
    const label = `@${options.resolveMentionName(match[1]!, match[2])}`
    result.push(
      inLink
        ? text(label)
        : { type: 'link', url: `${MENTION_LINK_SCHEME}${match[1]}`, children: [text(label)] },
    )
    last = start + match[0].length
  }
  if (last === 0) return [text(value)]
  if (last < value.length) result.push(text(value.slice(last)))
  return result
}

function transformChildren(parent: Parent, options: Options, inLink: boolean): void {
  const phrasing = PHRASING_PARENTS.has(parent.type)
  parent.children = parent.children.flatMap((child) =>
    transformNode(child as RootContent, options, inLink, phrasing),
  ) as Parent['children']
}

function transformNode(
  node: RootContent,
  options: Options,
  inLink: boolean,
  phrasing: boolean,
): RootContent[] {
  switch (node.type) {
    case 'text':
      return splitLineTaskMarkers(node.value).flatMap((part): PhrasingContent[] => {
        if (typeof part === 'string') return splitMentions(part, options, inLink)
        const task = options.lineTasks?.[part.taskIndex]
        if (!task) return []
        const done = task.status === 'done'
        const label = `${done ? '☑' : '✓'} ${options.taskLabel ?? ''}`.trim()
        // リンクの中では入れ子のリンクにならないよう文字のまま出す
        if (inLink) return [text(label)]
        // 直前の空白は目印の差し込み時に付けてある
        return [
          { type: 'link', url: `${done ? TASK_DONE_LINK_SCHEME : TASK_LINK_SCHEME}${task.id}`, children: [text(label)] },
        ]
      })
    case 'image': {
      // 画像は送信者指定の URL を自動取得しない。タップで開くリンクにし、リンクの中では代替テキストだけを残す
      const label = node.alt || options.imageLabel
      if (inLink) return [text(label)]
      return [{ type: 'link', url: protectDestination(node.url), title: node.title, children: [text(label)] }]
    }
    case 'imageReference': {
      const label = node.alt || options.imageLabel
      if (inLink) return [text(label)]
      return [
        {
          type: 'linkReference',
          identifier: node.identifier,
          label: node.label,
          referenceType: 'full',
          children: [text(label)],
        },
      ]
    }
    case 'html':
      // md4c は <video> 以外の HTML を描画せずに捨てる。本文が黙って消えないよう文字として出す
      return phrasing
        ? [text(removeLineTaskMarkers(node.value))]
        : [{ type: 'paragraph', children: [text(removeLineTaskMarkers(node.value))] }]
    case 'link': {
      node.url = protectDestination(node.url)
      transformChildren(node, options, true)
      // 自動リンクなど表示文字がリンク先そのものの長い URL は、Web と同じく見た目だけ省略する
      const only = node.children.length === 1 ? node.children[0] : undefined
      if (only?.type === 'text' && only.value === node.url && /^https?:\/\//i.test(node.url)) {
        only.value = truncateUrlForDisplay(only.value)
      }
      return [node]
    }
    case 'linkReference':
      transformChildren(node, options, true)
      return [node]
    case 'definition':
      node.url = protectDestination(node.url)
      return [node]
    case 'code':
    case 'inlineCode':
      // コードには行末ラベルを出さない。目印が紛れても表示に残さない
      node.value = removeLineTaskMarkers(node.value)
      return [node]
    default:
      if ('children' in node) transformChildren(node, options, inLink)
      return [node]
  }
}

export function toEnrichedMarkdown(content: string, options: Options): string {
  const tree: Root = fromMarkdown(content, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  })
  // md4c も連続する空行をまとめるため、入力した空行を段落として差し込む（Web と同じ規則）。
  // 置き換えたノードは位置情報を持たないため、変換より前に行う
  insertBlankLineSpacers(tree)
  transformChildren(tree, options, false)

  const markdown = toMarkdown(tree, {
    extensions: [gfmToMarkdown()],
    bullet: '-',
    emphasis: '*',
    strong: '*',
    fence: '`',
    fences: true,
    rule: '-',
    listItemIndent: 'one',
    unsafe: [
      // md4c は `||` を常にスポイラーとして扱う。チャットでは意図しない伏せ字になるため文字として出す
      { character: '|', after: '\\|' },
    ],
  }).replace(/\n+$/, '')

  return (
    markdown
      // 構文木の上で画像はリンクに変えてある。md4c とのパーサー差異に備えた安全策として、
      // 本文全体（コードの中も含む）でも画像構文を壊す
      .replaceAll('![', `!${IMAGE_BREAK}[`)
      // <video> だけは HTML ブロックとして動画プレイヤーになるため、同じく本文全体で無効にする
      .replace(/<(\s*\/?\s*video)/gi, `<${IMAGE_BREAK}$1`)
  )
}

export type MarkdownSegment =
  | { type: 'markdown'; content: string }
  | { type: 'mermaid'; definition: string }

function containsHorizontalScrollBlock(node: Parent, isRoot: boolean): boolean {
  return node.children.some((child) => {
    if (child.type === 'table') return true
    if (child.type === 'code') return !(isRoot && child.lang?.toLowerCase() === 'mermaid')
    return 'children' in child && containsHorizontalScrollBlock(child, false)
  })
}

// 表とコードブロックはネイティブの横スクロールになる。最上位の mermaid は図のカードになるので含めない。
// 一覧の行ごとに呼ばれるため、表・コードの記号が無い本文はパースしない（インデントのコードは引用やリストの中にもあるので、行頭に限らず見る）
export function hasHorizontalScrollBlock(content: string): boolean {
  if (!/[|`~\t]| {4}/.test(content)) return false
  const tree: Root = fromMarkdown(content, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  })
  return containsHorizontalScrollBlock(tree, true)
}

// 本文の最上位にある ```mermaid のコードブロックを図として分けて扱う。
// 図はネイティブの Markdown 描画で表示できないため、タップで全画面の図を開く部品に置き換える。
// 分割した本文どうしで参照リンクが切れないよう、参照定義は各本文の末尾にも付ける
export function splitMermaidSegments(content: string): MarkdownSegment[] {
  const tree: Root = fromMarkdown(content, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  })
  const diagrams = tree.children.filter(
    (node) => node.type === 'code' && node.lang?.toLowerCase() === 'mermaid' && node.position,
  )
  if (diagrams.length === 0) return [{ type: 'markdown', content }]

  const definitions = tree.children
    .filter((node) => node.type === 'definition' && node.position)
    .map((node) => content.slice(node.position!.start.offset, node.position!.end.offset))
    .join('\n')
  const markdownSegment = (text: string): MarkdownSegment[] =>
    text.trim()
      ? [{ type: 'markdown', content: definitions ? `${text}\n\n${definitions}` : text }]
      : []

  const segments: MarkdownSegment[] = []
  let last = 0
  for (const node of diagrams) {
    if (node.type !== 'code') continue
    const start = node.position!.start.offset!
    const end = node.position!.end.offset!
    segments.push(...markdownSegment(content.slice(last, start)))
    segments.push({ type: 'mermaid', definition: node.value })
    last = end
  }
  segments.push(...markdownSegment(content.slice(last)))
  return segments
}
