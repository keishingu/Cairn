import { describe, expect, it } from 'vitest'
import {
  createMilestoneSchema,
  createProjectSchema,
  createTaskSchema,
  updateTaskSchema,
  patchMilestoneSchema,
  patchMeSchema,
  patchProfileAttributesSchema,
  patchWorkspaceSettingsSchema,
  postMessageSchema,
} from './index'
import { AI_CHAT_SYSTEM_PROMPT_MAX_LENGTH } from '../config/ai-chat-model'

describe('patchMeSchema', () => {
  it('テーマとハイライトカラーの許可値を受け入れる', () => {
    expect(patchMeSchema.safeParse({ theme: 'dark', accentId: 'violet' }).success).toBe(true)
  })

  it('未定義のハイライトカラーを拒否する', () => {
    expect(patchMeSchema.safeParse({ accentId: 'unknown' }).success).toBe(false)
  })

  it('言語設定の許可値を受け入れ、未知の値を拒否する', () => {
    expect(patchMeSchema.safeParse({ locale: 'en' }).success).toBe(true)
    expect(patchMeSchema.safeParse({ locale: 'ko' }).success).toBe(true)
    expect(patchMeSchema.safeParse({ locale: 'system' }).success).toBe(true)
    expect(patchMeSchema.safeParse({ locale: 'fr' }).success).toBe(false)
  })


  it('カレンダーの週の始まりは日曜と月曜だけ受け入れる', () => {
    expect(patchMeSchema.safeParse({ calendarWeekStart: 'monday' }).success).toBe(true)
    expect(patchMeSchema.safeParse({ calendarWeekStart: 'friday' }).success).toBe(false)
  })

  it('マイルストーンの開始前通知は選択肢の分数だけ受け入れる', () => {
    expect(patchMeSchema.safeParse({ milestoneReminderMinutes: 0 }).success).toBe(true)
    expect(patchMeSchema.safeParse({ milestoneReminderMinutes: 1440 }).success).toBe(true)
    expect(patchMeSchema.safeParse({ milestoneReminderMinutes: 5 }).success).toBe(false)
    expect(patchMeSchema.safeParse({ milestoneReminderMinutes: '30' }).success).toBe(false)
  })
})

describe('patchProfileAttributesSchema', () => {
  it('属性IDの順序を保つ', () => {
    const result = patchProfileAttributesSchema.safeParse({
      attributeIds: [
        '00000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000002',
      ],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.attributeIds).toEqual([
        '00000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000002',
      ])
    }
  })

  it('重複・6件以上・UUID以外を拒否する', () => {
    const first = '00000000-0000-0000-0000-000000000001'
    expect(patchProfileAttributesSchema.safeParse({ attributeIds: [first, first] }).success).toBe(false)
    expect(patchProfileAttributesSchema.safeParse({
      attributeIds: Array.from(
        { length: 6 },
        (_, index) => `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`,
      ),
    }).success).toBe(false)
    expect(patchProfileAttributesSchema.safeParse({ attributeIds: ['not-a-uuid'] }).success).toBe(false)
  })
})

describe('createProjectSchema', () => {
  it('有効なデータを受け入れる', () => {
    const result = createProjectSchema.safeParse({
      workspaceId: '00000000-0000-0000-0000-000000000001',
      title: '北アルプス縦走計画',
    })
    expect(result.success).toBe(true)
  })

  it('タイトルが空の場合エラーになる', () => {
    const result = createProjectSchema.safeParse({
      workspaceId: '00000000-0000-0000-0000-000000000001',
      title: '',
    })
    expect(result.success).toBe(false)
  })

  it('workspaceId が UUID でない場合エラーになる', () => {
    const result = createProjectSchema.safeParse({
      workspaceId: 'not-a-uuid',
      title: 'テスト',
    })
    expect(result.success).toBe(false)
  })

  it('memberUserIds に UUID 配列を指定できる', () => {
    const result = createProjectSchema.safeParse({
      workspaceId: '00000000-0000-0000-0000-000000000001',
      title: 'テスト',
      memberUserIds: [
        '00000000-0000-0000-0000-000000000010',
        '00000000-0000-0000-0000-000000000011',
      ],
    })
    expect(result.success).toBe(true)
  })

  it('memberUserIds が 50 件を超えても受け入れる', () => {
    const memberUserIds = Array.from({ length: 51 }, (_, index) =>
      `00000000-0000-0000-0000-${String(index + 10).padStart(12, '0')}`,
    )
    const result = createProjectSchema.safeParse({
      workspaceId: '00000000-0000-0000-0000-000000000001',
      title: 'テスト',
      memberUserIds,
    })
    expect(result.success).toBe(true)
  })
})

describe('createTaskSchema', () => {
  it('デフォルト優先度は medium になる', () => {
    const result = createTaskSchema.safeParse({
      projectId: '00000000-0000-0000-0000-000000000001',
      title: 'テント場を予約する',
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.priority).toBe('medium')
    }
  })

  it('高優先度を設定できる', () => {
    const result = createTaskSchema.safeParse({
      projectId: '00000000-0000-0000-0000-000000000001',
      title: '計画書を最新版に更新する',
      priority: 'high',
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.priority).toBe('high')
    }
  })

  it('無効な優先度はエラーになる', () => {
    const result = createTaskSchema.safeParse({
      projectId: '00000000-0000-0000-0000-000000000001',
      title: 'テスト',
      priority: 'critical',
    })
    expect(result.success).toBe(false)
  })

  it('通常チャンネルを指定できる', () => {
    const result = createTaskSchema.safeParse({
      channelId: '00000000-0000-0000-0000-000000000002',
      title: '最後にバックアップを取る',
    })
    expect(result.success).toBe(true)
  })

  it('プロジェクトと通常チャンネルの同時指定は拒否する', () => {
    const result = createTaskSchema.safeParse({
      projectId: '00000000-0000-0000-0000-000000000001',
      channelId: '00000000-0000-0000-0000-000000000002',
      title: '曖昧な所属',
    })
    expect(result.success).toBe(false)
  })
})

describe('createTaskSchema の説明', () => {
  const base = { projectId: '00000000-0000-0000-0000-000000000001', title: 'タスク' }

  it('説明は10000文字まで受け付ける', () => {
    expect(createTaskSchema.safeParse({ ...base, description: 'あ'.repeat(10000) }).success).toBe(true)
  })

  it('説明が10001文字以上ならエラーになる', () => {
    expect(createTaskSchema.safeParse({ ...base, description: 'あ'.repeat(10001) }).success).toBe(false)
  })
})

describe('updateTaskSchema', () => {
  it('説明だけの更新を受け付ける', () => {
    const result = updateTaskSchema.safeParse({ description: '詳細メモ' })
    expect(result.success).toBe(true)
  })

  it('説明を null にして消去できる', () => {
    const result = updateTaskSchema.safeParse({ description: null })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.description).toBeNull()
  })

  it('説明が10001文字以上ならエラーになる', () => {
    expect(updateTaskSchema.safeParse({ description: 'あ'.repeat(10001) }).success).toBe(false)
  })

  it('更新項目が1つもなければエラーになる', () => {
    expect(updateTaskSchema.safeParse({}).success).toBe(false)
  })
})

describe('createMilestoneSchema', () => {
  it('有効なデータを受け入れる', () => {
    const result = createMilestoneSchema.safeParse({
      title: '高所順応',
      description: '標高に慣れる期間',
      startDate: '2026-08-01',
      endDate: '2026-08-03',
      startTime: '09:30',
      endTime: '17:00',
    })
    expect(result.success).toBe(true)
  })

  it('タイトルを trim して空ならエラーになる', () => {
    const result = createMilestoneSchema.safeParse({
      title: '   ',
    })
    expect(result.success).toBe(false)
  })

  it('日付形式でない場合はエラーになる', () => {
    const result = createMilestoneSchema.safeParse({
      title: '高所順応',
      startDate: '2026/08/01',
    })
    expect(result.success).toBe(false)
  })

  it('時刻形式でない場合はエラーになる', () => {
    const result = createMilestoneSchema.safeParse({
      title: '高所順応',
      startTime: '25:00',
    })
    expect(result.success).toBe(false)
  })
})

describe('マイルストーン期間の順序', () => {
  it('逆転した日付と同日の逆転した時刻を拒否する', () => {
    expect(createMilestoneSchema.safeParse({ title: '予定', startDate: '2026-08-10', endDate: '2026-08-09' }).success).toBe(false)
    expect(createMilestoneSchema.safeParse({ title: '予定', startDate: '2026-08-10', endDate: '2026-08-10', startTime: '15:00', endTime: '10:00' }).success).toBe(false)
    expect(patchMilestoneSchema.safeParse({ startDate: '2026-08-10', endDate: '2026-08-10', startTime: '15:00', endTime: '10:00' }).success).toBe(false)
  })
  it('同時刻、日をまたぐ期間、日付未指定を受け入れる', () => {
    expect(createMilestoneSchema.safeParse({ title: '予定', startDate: '2026-08-10', endDate: '2026-08-10', startTime: '15:00', endTime: '15:00' }).success).toBe(true)
    expect(createMilestoneSchema.safeParse({ title: '予定', startDate: '2026-08-10', endDate: '2026-08-11', startTime: '15:00', endTime: '10:00' }).success).toBe(true)
    expect(createMilestoneSchema.safeParse({ title: '予定', startTime: '15:00', endTime: '10:00' }).success).toBe(true)
  })
})

describe('patchMilestoneSchema', () => {
  it('世代情報だけでは更新対象なしとして拒否する', () => {
    expect(patchMilestoneSchema.safeParse({ expectedUpdatedAt: '2026-08-01T00:00:00.000Z' }).success).toBe(false)
  })

  it('completed だけの更新を受け入れる', () => {
    const result = patchMilestoneSchema.safeParse({ completed: true })
    expect(result.success).toBe(true)
  })

  it('nullable な日付と説明を受け入れる', () => {
    const result = patchMilestoneSchema.safeParse({
      description: null,
      startDate: null,
      endDate: null,
      startTime: null,
      endTime: null,
    })
    expect(result.success).toBe(true)
  })

  it('更新対象が空ならエラーになる', () => {
    const result = patchMilestoneSchema.safeParse({})
    expect(result.success).toBe(false)
  })
})

describe('ワークスペース設定更新スキーマ', () => {
  it('空のプロジェクト名称を既定値へ戻すため null に正規化する', () => {
    const result = patchWorkspaceSettingsSchema.safeParse({ projectLabel: '   ' })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.projectLabel).toBeNull()
    }
  })

  it('AIチャットのモデルは選択肢のID（日付サフィックスなし）だけ受け入れる', () => {
    for (const aiChatModel of ['gpt-5', 'claude-sonnet-5-5', 'claude-opus-5-5']) {
      expect(patchWorkspaceSettingsSchema.safeParse({ aiChatModel }).success).toBe(true)
    }
    for (const aiChatModel of ['claude-sonnet-5-5-20260101', 'claude-haiku-5-5', 'gpt-5-mini', '']) {
      expect(patchWorkspaceSettingsSchema.safeParse({ aiChatModel }).success).toBe(false)
    }
  })

  it('メンバーが選べるモデルは重複を除いて決まった順にそろえ、空は受け入れない', () => {
    const result = patchWorkspaceSettingsSchema.safeParse({
      aiChatAllowedModels: ['claude-opus-5-5', 'gpt-5', 'claude-opus-5-5'],
    })
    expect(result.success && result.data.aiChatAllowedModels).toEqual(['gpt-5', 'claude-opus-5-5'])
    expect(patchWorkspaceSettingsSchema.safeParse({ aiChatAllowedModels: [] }).success).toBe(false)
    expect(patchWorkspaceSettingsSchema.safeParse({ aiChatAllowedModels: ['claude-haiku-5-5'] }).success).toBe(false)
  })

  it('AIチャットのシステムプロンプトは前後の空白を除き、空なら未設定（null）に戻す', () => {
    const trimmed = patchWorkspaceSettingsSchema.safeParse({ aiChatSystemPrompt: '\n 敬体で答える \n' })
    expect(trimmed.success && trimmed.data.aiChatSystemPrompt).toBe('敬体で答える')
    for (const aiChatSystemPrompt of ['', '  \n ', null]) {
      const result = patchWorkspaceSettingsSchema.safeParse({ aiChatSystemPrompt })
      expect(result.success && result.data.aiChatSystemPrompt).toBeNull()
    }
  })

  it('AIチャットのシステムプロンプトは上限の文字数までだけ受け入れる', () => {
    const atLimit = 'あ'.repeat(AI_CHAT_SYSTEM_PROMPT_MAX_LENGTH)
    expect(patchWorkspaceSettingsSchema.safeParse({ aiChatSystemPrompt: atLimit }).success).toBe(true)
    expect(patchWorkspaceSettingsSchema.safeParse({ aiChatSystemPrompt: `${atLimit}あ` }).success).toBe(false)
  })

  it('資料検索の新しさの重みは選択肢の段階だけ受け入れる', () => {
    for (const aiSearchRecencyWeight of ['none', 'weak', 'medium', 'strong']) {
      expect(patchWorkspaceSettingsSchema.safeParse({ aiSearchRecencyWeight }).success).toBe(true)
    }
    for (const aiSearchRecencyWeight of ['', 'off', 'max', 365, null]) {
      expect(patchWorkspaceSettingsSchema.safeParse({ aiSearchRecencyWeight }).success).toBe(false)
    }
  })
})

describe('postMessageSchema', () => {
  it('オフライン再送用のclientMessageIdを受け付ける', () => {
    expect(
      postMessageSchema.safeParse({
        channelId: '10000000-0000-4000-8000-000000000001',
        clientMessageId: '20000000-0000-4000-8000-000000000001',
        content: '圏外から送信',
      }).success,
    ).toBe(true)
  })

  it('デフォルトの messageType は text になる', () => {
    const result = postMessageSchema.safeParse({
      channelId: '00000000-0000-0000-0000-000000000001',
      content: 'こんにちは',
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.messageType).toBe('text')
    }
  })

  it('空のメッセージはエラーになる', () => {
    const result = postMessageSchema.safeParse({
      channelId: '00000000-0000-0000-0000-000000000001',
      content: '',
    })
    expect(result.success).toBe(false)
  })
})
