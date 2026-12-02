ALTER TYPE "AiAssistantType" ADD VALUE 'STORE';

ALTER TABLE "ai_conversations" ADD COLUMN "context_summary" JSONB;

ALTER TABLE "ai_query_logs"
  ADD COLUMN "client_message_id" UUID,
  ADD COLUMN "permission_scope" TEXT;

CREATE UNIQUE INDEX "ai_query_logs_conversation_id_client_message_id_key"
  ON "ai_query_logs"("conversation_id", "client_message_id");

CREATE INDEX "ai_query_logs_conversation_id_created_at_id_idx"
  ON "ai_query_logs"("conversation_id", "created_at", "id");
