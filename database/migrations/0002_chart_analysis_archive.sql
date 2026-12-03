CREATE TABLE IF NOT EXISTS "chart_analysis_archives" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "symbol" text NOT NULL,
  "timeframes" jsonb NOT NULL,
  "charts" jsonb NOT NULL,
  "result" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "chart_analysis_archives_user_created_idx"
  ON "chart_analysis_archives" ("user_id", "created_at");
