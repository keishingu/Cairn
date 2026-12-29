-- 停止ボタンを押した依頼のメッセージ ID の一覧。回答を生成している関数が読んで止める（lib/ai/stop-watcher.ts）
ALTER TABLE "ai_conversations" ADD COLUMN "stop_requested_message_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
