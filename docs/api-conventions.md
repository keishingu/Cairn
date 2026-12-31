# API ルート実装規約

> **ステータス**: 現行リファレンス（実装に追従して更新する）

## 認証

認証は常に必須。`DATABASE_URL` と Supabase の設定が必要。未認証は `/auth/login` へリダイレクト。

### API ルートでのユーザー取得

新しい API ルートを作るときは、必ず `getAuthContext()` を使ってユーザー ID とワークスペース ID を取得する。`DEV_*` のハードコード ID は書かない。

```ts
import { getAuthContext } from '@/lib/get-auth-context'

export async function POST(req: Request) {
  const { ctx, error } = await getAuthContext()
  if (error) return error  // 未認証なら 401 を返す

  // ctx.userId, ctx.workspaceId が使える
}
```

`getAuthContext()` は `Authorization: Bearer <token>` ヘッダーを優先し、なければ Cookie にフォールバックする。Cookie の場合は、別サイトのページから送られたリクエスト（`Origin` が自サイトと違うもの）を 401 にする。ログアウト済みのセッションも、JWT の期限内でも 401 にする（[`security-policy.md`](./security-policy.md#セッションと-cookie)）。

#### 閲覧のみ（viewer）の扱い

`getAuthContext()` は既定で viewer を 403（「閲覧専用メンバーはこの操作を実行できません」）にする。viewer にも通すのは次の2種類だけで、これらは `getAuthContext({ allowViewer: true })` を付ける。

- GET（読み取り）。ただし AI チャット・実行案・調査 API・メッセージからのタスク化/ギャラリー追加の候補取得など、viewer が使わない機能の GET には付けない
- 本人にしか影響しない書き込み: WebView のセッション引き継ぎ（`auth/webview-handoff`）、既読（`channels/[id]/read`）、`me` 配下（プロフィール・アバター・ブロック）、通知の既読、Push 購読、ピン留め、保存済みファイルフィルター、ブックマーク、通報、カレンダー連携、MCP 接続・API トークンの解除、自分宛ての AI PMO 通知へのフィードバック、開いているアプリのモーダルを閉じる操作（member から viewer に変わった人が、残った自分の状態を片付けられるようにするため）

既定を拒否にしているのは、書き込みルートを足したときに付け忘れても viewer が書き込めないようにするため（fail-closed）。閲覧範囲は member と同じなので、`requireProjectAccess` / `requireChannelAccess` / `isWorkspaceMember` / `requireRole(role, 'member')` は viewer を通す。SQL 側（`can_access_channel()` などの `role <> 'guest'`）も変更していない。

### 例外: アプリの Bot が使う `/api/app-api/<method>`

アプリ（プラグイン）の Bot だけが使う Web API は `getAuthContext()` を使わず、Bot トークン（`cairn_bot_...`）を `verifyBotToken()` で検証する。人間のセッション・PAT・MCP の資格情報では通さない。権限はワークスペースロールではなく、インストールのスコープと Bot が参加しているチャンネル（`app_channel_memberships`）だけで決める。応答は Slack の Web API に合わせ、HTTP ステータスは常に 200（呼び出し回数の超過だけ 429）で `{ ok, error }` を返す。詳細は [`app-platform-design.md`](./app-platform-design.md) §3.3・§6。

---

## サインアップフロー

1. `/auth/signup` でメール・パスワード・表示名を入力
2. Supabase Auth でユーザー作成（`auth.users`）。メール確認が必要な設定の場合は `/auth/verify-email` へ
3. `/api/auth/setup` を呼び出し、`profiles` テーブルへのプロフィール作成を行う（ワークスペースはここでは作らない）
4. 招待経由なら `/invite/[token]` へ、通常は `/onboarding` へリダイレクト。オンボーディングで最初のワークスペースを作成する（`/api/auth/setup` に `workspaceName` を渡す）

招待ページ `/invite/[token]` は全件 `noindex` とし、リクエストごとにサーバーで招待の有効性を確認する。期限切れ・削除済み・利用上限到達時はページを HTTP 404 で返す。招待情報 API は利用上限到達時の HTTP 410 を維持する。

メール確認後に招待付きでパスワードログインした場合、プロフィール初期化を通らず招待ページへ戻ることがある。招待承認 API は、有効な招待を確保した後、認証済み本人のプロフィールがなければメンバー登録と同じトランザクションで作成する。既存プロフィールは上書きせず、新規ワークスペースも作成しない。

---

## 権限

方針は [`AGENTS.md`](../AGENTS.md)「権限モデル」。補足:

- プロジェクトロールの表示名・色・並び順はワークスペース単位の `project_roles` が共有元。初期値は「リーダー」「サブリーダー」「メンバー」で、`legacy_role = 'member'` の行を新規参加時のデフォルトとする
- `project_members.role` はローリングデプロイ互換用に残している。新コードは `role_id` を優先する
- 403 のメッセージ例: 「この操作には管理者以上の権限が必要です」

---

## API サーバーの分離

Web も Expo も Next.js Route Handlers を共有する。Hono などへの API 分離は、Next.js から独立したスケール・デプロイ分離が必要になった時点で改めて検討する。
