/**
 * アプリが管理する localStorage キーの一覧。
 *
 * 命名規則: `cairn:<snake_case>`
 *   - プレフィックス `cairn:` は必須（他ライブラリのキーとの衝突を防ぐ）
 *   - `:` 以降は snake_case（小文字英数字とアンダースコアのみ）
 *   - 新しいキーは必ずこのオブジェクトに追加し、インラインの文字列リテラルで書かない
 *
 * ※ next-themes が設定する `theme` キーはライブラリ管理のため対象外。
 */
export const STORAGE_KEYS = {
  accent:                    'cairn:accent',
  projects_view_pc:          'cairn:projects_view_pc',
  projects_view_mob:         'cairn:projects_view_mobile',
  projects_filter:           'cairn:projects_filter',
  projects_scope:            'cairn:projects_scope',
  projects_status_filter:    'cairn:projects_status_filter',
  projects_member_filter:    'cairn:projects_member_filter',
  calendar_view:             'cairn:calendar_view',
  calendar_week_start:       'cairn:calendar_week_start',
  calendar_status_filter:    'cairn:calendar_status_filter',
  calendar_member_filter:    'cairn:calendar_member_filter',
  calendar_gcal_hidden:      'cairn:calendar_gcal_hidden',
  kanban_status_filter:      'cairn:kanban_status_filter',
  kanban_member_filter:      'cairn:kanban_member_filter',
  sidebar_collapsed:         'cairn:sidebar_collapsed',
  project_detail_tab:        'cairn:project_detail_tab',
  projects_list_view:        'cairn:projects_list_view',
  projects_table_sort:       'cairn:projects_table_sort',
  webview_mode:              'cairn:webview_mode',
  chat_archived_collapsed:   'cairn:chat_archived_collapsed',
  chat_archived_channels_collapsed: 'cairn:chat_archived_channels_collapsed',
  chat_last_channel_id:      'cairn:chat_last_channel_id',
  chat_sidebar_width:        'cairn:chat_sidebar_width',
  chat_detail_width:         'cairn:chat_detail_width',
  chat_send_key:             'cairn:chat_send_key',
  tasks_status_filter:       'cairn:tasks_status_filter',
  tasks_scope:               'cairn:tasks_scope',
} as const

export type StorageKey = typeof STORAGE_KEYS[keyof typeof STORAGE_KEYS]

const CHAT_DRAFT_PREFIX = 'cairn:chat_draft_'
/** チャンネル別の未送信ドラフトキー (cairn:chat_draft_<channelId>) */
export const chatDraftKey = (channelId: string) => `${CHAT_DRAFT_PREFIX}${channelId}` as const

/** 本人のデータ（未送信の下書き・開いていたチャンネル）を消す。ログアウト後の端末に残さない。表示設定は残す */
export function clearSignedInStorage(): void {
  try {
    const storage = window.localStorage
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    for (const key of keys) {
      if (key?.startsWith(CHAT_DRAFT_PREFIX) || key === STORAGE_KEYS.chat_last_channel_id) storage.removeItem(key)
    }
  } catch (error) {
    // ブラウザの設定で保存領域を使えないとき。ログアウトは済んでいるので止めない
    console.error('[clearSignedInStorage] failed:', error)
  }
}

/** プロジェクト別の完了済みマイルストーン折りたたみ状態 */
/** チャット一覧のセクション別の並び順 */
export const chatListSortKey = (section: 'projects' | 'channels' | 'dms') =>
  `cairn:chat_list_sort_${section}` as const

export const chatCompletedMilestonesCollapsedKey = (projectId: string) =>
  `cairn:chat_completed_milestones_collapsed_${projectId}` as const

/** チャンネル別のアーカイブ済みスレッド折りたたみ状態 */
export const chatArchivedThreadsCollapsedKey = (channelId: string) =>
  `cairn:chat_archived_threads_collapsed_${channelId}` as const

/** ユーザー別の最近使ったリアクション（新しい順の絵文字の JSON 配列） */
export const reactionHistoryKey = (userId: string) => `cairn:reaction_history_${userId}` as const
