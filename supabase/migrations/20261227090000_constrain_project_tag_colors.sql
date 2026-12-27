-- プロジェクトタグを設定画面で管理できるようにする。色はプロフィール属性と同じパレットの ID だけを保存する。
-- tags へ書き込むコードはこれまで無く、既存の行は開発用シードの HEX だけのため、グレーへ寄せる。
-- NOT NULL 化と CHECK は書き換えと同時に行う必要があるため、1つの DO ブロックにまとめる。
DO $$
BEGIN
  LOCK TABLE "tags" IN ACCESS EXCLUSIVE MODE;
  UPDATE "tags" SET "color" = 'slate'
  WHERE "color" IS NULL OR "color" NOT IN ('slate', 'blue', 'emerald', 'amber', 'violet', 'rose');
  ALTER TABLE "tags" ALTER COLUMN "color" SET DEFAULT 'slate';
  ALTER TABLE "tags" ALTER COLUMN "color" SET NOT NULL;
  ALTER TABLE "tags" ADD CONSTRAINT "tags_color_check"
    CHECK ("color" IN ('slate', 'blue', 'emerald', 'amber', 'violet', 'rose'));
END $$;
