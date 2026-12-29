-- 生成中の AI の回答。依頼と回答は生成が終わってから ai_messages に保存するため、通信が切れた画面は、
-- まだ作っている途中なのか失敗したのかを ai_messages からは判断できない。始めるときに足し、終わったら（成否によらず）消す
CREATE TABLE "ai_chat_generations" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_chat_generations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_chat_generations" ADD CONSTRAINT "ai_chat_generations_conversation_id_ai_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."ai_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ai_chat_generations_conversation" ON "ai_chat_generations" USING btree ("conversation_id");--> statement-breakpoint
REVOKE ALL ON TABLE "ai_chat_generations" FROM anon, authenticated;--> statement-breakpoint
-- 生成が終わったことを会話の本人へ届け、待っている画面に取り直させる。本文も ID も載せない
CREATE FUNCTION public.broadcast_ai_chat_generation_end()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  recipient uuid;
BEGIN
  SELECT c.created_by INTO recipient FROM public.ai_conversations c WHERE c.id = OLD.conversation_id;
  -- 会話ごと消えたときは届け先が無い
  IF recipient IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM realtime.broadcast_changes(
    'user:' || recipient::text,
    TG_OP,
    TG_OP,
    TG_TABLE_NAME,
    TG_TABLE_SCHEMA,
    NULL::public.ai_chat_generations,
    NULL::public.ai_chat_generations
  );
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.broadcast_ai_chat_generation_end() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
CREATE TRIGGER broadcast_ai_chat_generation_end
AFTER DELETE ON public.ai_chat_generations
FOR EACH ROW EXECUTE FUNCTION public.broadcast_ai_chat_generation_end();
