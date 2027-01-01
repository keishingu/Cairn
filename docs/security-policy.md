# セキュリティ方針

種別: **現行**。パスワードの総当たり対策・セッションと Cookie・アップロードの検証・脆弱な依存パッケージの修正期限を定める。

## パスワードの総当たり対策

メールとパスワードのログインは、ブラウザ・アプリから Supabase Auth へ直接送られる。Cairn のサーバーは通らないため、制限は Supabase のダッシュボードで設定する（`cairn-preview` / `cairn-production` の両方）。

| 対策 | 設定 | 値 |
|---|---|---|
| 試行回数の制限 | Authentication → Rate Limits → sign-ups and sign-ins | IP アドレスごとに5分間30回（Supabase の既定値）以下 |
| 自動化された試行の遮断 | Authentication → Attack Protection → CAPTCHA | 一般公開までに有効にする。Web とモバイルのログイン・登録画面、パスワード変更の3か所にトークンを渡す実装が先に必要 |
| 漏えい済みパスワードの拒否 | Authentication → Attack Protection → Leaked password protection | 有効 |
| 最小の長さ | Authentication → Providers → Email → Minimum password length | 8文字以上 |
| 変更時の本人確認 | Authentication → Providers → Email → Secure password change / Require current password when updating | どちらも有効 |

- **アカウント単位のロックアウトは設けない**。他人のメールアドレスで失敗を繰り返すだけで本人を締め出せてしまうため、制限は送信元の IP アドレス単位にする
- ログインの失敗は、メールアドレスの登録の有無が分からない共通の文言で返す
- パスワードの変更画面（設定 → アカウント）は、現在のパスワードでログインし直してから変更する。画面を通さず Supabase Auth を直接呼ぶ変更は、上の「変更時の本人確認」の設定だけが防ぐ
- トークンを受け取る API の制限: MCP・アプリの Bot・OIDC の UserInfo はトークンごとに1分120回。トークンは256ビットの乱数で、総当たりの対象にならない

## セッションと Cookie

- Cookie の名前と属性は `packages/shared/src/config/cookies.ts` と `apps/web/src/lib/supabase/session-cookie.ts` に集約する。本番は `Secure` と `__Host-` 接頭辞を必ず付ける（サブドメインや http から上書きされない）。http で開くローカル開発だけは付けない
- 旧名のセッション Cookie（`sb-…-auth-token`）は、日本時間 2027-02-01 0:00（`LEGACY_SESSION_DEADLINE`）までは開いたときに新しい名前へ移し、以後は読まずに消す。旧名には `__Host-` の保護が無いため、期限を延ばさない。過ぎたら引き継ぎのコードを削除する
- 言語・ワークスペースなど、セッション以外の旧名の Cookie も、新しい名前が無いときだけ読む
- セッション Cookie に `HttpOnly` は付けない。ブラウザの Supabase クライアントが読む構成のため
- **ログアウトとパスワード変更は、発行済みのアクセストークンにも効かせる**。JWT は期限まで署名検証を通るので、`getAuthContext()` が `auth.sessions` にセッションが残っているかを所属と同じクエリで確かめる。owner / admin は毎回、それ以外は最大30秒遅れる。購読中の Realtime は JWT の期限まで残る
- 失効した端末は、API の 401 を受けてセッションの更新を試し、失効を確かめたら Cookie（モバイルは端末の保存）を消してログイン画面へ移る（`fetchWithAuth` / `apiFetch`）
- **Cookie で認証するリクエストは、`Origin` が自サイトと違えば 401 にする**（CSRF 対策）。`Authorization: Bearer` はブラウザが自動で送らないため対象外
- ログアウト時とログイン画面を開いたときに、未送信の下書きなど本人のデータを localStorage から消す。本人のデータを保存するキーを足したら `clearSignedInStorage()`（`apps/web/src/lib/storage-keys.ts`）にも足す
- OAuth の認可コード（MCP・「Cairn でログイン」）が再び使われたら、そのコードで発行したトークンも失効させる。ID トークンは取り消せないが、期限は5分

## アップロードの検証

拡張子と MIME タイプはクライアントが自由に書けるため、サーバーが保存先のファイルの先頭を読み、中身が形式と一致するかを `verifiedMimeType()`（`apps/web/src/lib/attachments/verify-content.ts`）で確かめる。一致しなければ登録せずに削除する。受け付ける形式を増やすときは、この関数にも判定を足す（足さないと拒否される）。

## 依存パッケージの修正期限

脆弱性が公開されてから、修正版を本番に反映するまでの期限。

| 深刻度 | 期限 |
|---|---|
| Critical | 7日 |
| High | 30日 |
| Medium | 90日 |
| Low | 次の定期更新 |

- 悪用が確認されているものは、深刻度によらず Critical として扱う
- 脆弱性の無い更新も、四半期に1回はまとめて反映する
- 間接的な依存は、ルートの `package.json` の `pnpm.overrides` で修正版に上げる。上位のパッケージが修正版を要求するようになったら外す
- 期限までに直せないものは、理由と影響を下の表に残す

### 期限の例外

| パッケージ | 理由 | 影響 | 解消の条件 |
|---|---|---|---|
| `zod` 3 系 | 3 系に修正版が無い。AI SDK v4 と Inngest が 3 系を要求する | 入力の検証で処理が重くなる可能性 | AI SDK・Inngest の更新と zod 4 への移行 |
| `decode-uri-component` 0.2 系 | 修正版は ESM 専用で、読み込む側（`query-string` 7）が対応していない | モバイルアプリのリンク解析だけで使う | React Navigation 側の更新 |

## URL に含まれるトークンの例外

カレンダーの購読 URL（`/api/calendar/ical?token=…`）はトークンをクエリに含む。Google カレンダーなどの購読側が、ヘッダーでの認証に対応していないため。トークンは予定の読み取りだけに使え、応答は `no-store` にする。新しい API では、トークンを URL に入れない。
