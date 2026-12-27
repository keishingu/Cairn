-- マイルストーンの開始前通知。通知種別・個人設定・送信記録（同じ開始日時への二重送信を防ぐ）を追加する。
ALTER TYPE "public"."notification_type" ADD VALUE IF NOT EXISTS 'milestone';--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "milestone_reminder_minutes" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_milestone_reminder_minutes_check" CHECK ("profiles"."milestone_reminder_minutes" in (0, 10, 30, 60, 1440));--> statement-breakpoint
CREATE TABLE "milestone_start_reminders" (
	"milestone_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "milestone_start_reminders_milestone_id_user_id_starts_at_pk" PRIMARY KEY("milestone_id","user_id","starts_at")
);
--> statement-breakpoint
ALTER TABLE "milestone_start_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "milestone_start_reminders" ADD CONSTRAINT "milestone_start_reminders_milestone_id_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."milestones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_start_reminders" ADD CONSTRAINT "milestone_start_reminders_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;
