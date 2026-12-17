-- Generated with scripts/cloudflare_transfer.py schema. Review schema changes against PostgreSQL.

CREATE TABLE "addon_items" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "short_name" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL,
  "duration_minutes" INTEGER,
  "default_commission_bps" INTEGER,
  "position" INTEGER NOT NULL,
  "is_enabled" INTEGER NOT NULL DEFAULT 1 CHECK ("is_enabled" IN (0,1)),
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "addon_items_pkey" PRIMARY KEY (id),
  CONSTRAINT "addon_items_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "addon_items_valid_values" CHECK (((amount_cents >= 0) AND ((duration_minutes IS NULL) OR ((duration_minutes >= 0) AND (duration_minutes <= 720))) AND ((default_commission_bps IS NULL) OR ((default_commission_bps >= 0) AND (default_commission_bps <= 10000)))))
) STRICT;

CREATE TABLE "ai_change_previews" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "canonical_payload_json" TEXT NOT NULL CHECK ("canonical_payload_json" IS NULL OR json_valid("canonical_payload_json")),
  "base_versions_json" TEXT NOT NULL CHECK ("base_versions_json" IS NULL OR json_valid("base_versions_json")),
  "warnings_json" TEXT NOT NULL CHECK ("warnings_json" IS NULL OR json_valid("warnings_json")),
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'CONFIRMED', 'EXPIRED', 'CANCELLED')),
  "expires_at" TEXT NOT NULL,
  "confirmed_at" TEXT,
  "consumed_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT "ai_change_previews_pkey" PRIMARY KEY (id),
  CONSTRAINT "ai_change_previews_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "ai_conversations" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "assistant_type" TEXT NOT NULL CHECK ("assistant_type" IN ('WORK_RECORD', 'FINANCE', 'STORE')),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "last_message_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "context_summary" TEXT CHECK ("context_summary" IS NULL OR json_valid("context_summary")),
  CONSTRAINT "ai_conversations_pkey" PRIMARY KEY (id),
  CONSTRAINT "ai_conversations_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "ai_conversations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "ai_query_logs" (
  "id" TEXT NOT NULL,
  "conversation_id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "model_provider" TEXT NOT NULL,
  "model_name" TEXT NOT NULL,
  "input_text" TEXT NOT NULL,
  "tool_calls_json" TEXT CHECK ("tool_calls_json" IS NULL OR json_valid("tool_calls_json")),
  "tool_results_redacted_json" TEXT CHECK ("tool_results_redacted_json" IS NULL OR json_valid("tool_results_redacted_json")),
  "outcome" TEXT NOT NULL,
  "latency_ms" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "client_message_id" TEXT,
  "permission_scope" TEXT,
  CONSTRAINT "ai_query_logs_conversation_id_fkey" FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "ai_query_logs_pkey" PRIMARY KEY (id),
  CONSTRAINT "ai_query_logs_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "audit_log_transactions" (
  "audit_log_id" TEXT NOT NULL,
  "transaction_id" TEXT NOT NULL,
  CONSTRAINT "audit_log_transactions_audit_log_id_fkey" FOREIGN KEY (audit_log_id) REFERENCES audit_logs(id) ON DELETE CASCADE,
  CONSTRAINT "audit_log_transactions_pkey" PRIMARY KEY (audit_log_id)
) STRICT;

CREATE TABLE "audit_logs" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "actor_user_id" TEXT,
  "actor_membership_id" TEXT,
  "source" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "business_date" TEXT,
  "before_json" TEXT CHECK ("before_json" IS NULL OR json_valid("before_json")),
  "after_json" TEXT CHECK ("after_json" IS NULL OR json_valid("after_json")),
  "reason" TEXT,
  "request_id" TEXT NOT NULL,
  "idempotency_key_hash" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "actor_snapshot_json" TEXT CHECK ("actor_snapshot_json" IS NULL OR json_valid("actor_snapshot_json")),
  "origin_audit_id" TEXT,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY (id),
  CONSTRAINT "audit_logs_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "audit_row_changes" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "store_id" TEXT NOT NULL,
  "transaction_id" TEXT NOT NULL,
  "table_name" TEXT NOT NULL,
  "row_id" TEXT NOT NULL,
  "before_json" TEXT CHECK ("before_json" IS NULL OR json_valid("before_json")),
  "after_json" TEXT CHECK ("after_json" IS NULL OR json_valid("after_json")),
  CONSTRAINT "audit_row_changes_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE "audit_undos" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "transaction_id" TEXT NOT NULL,
  "audit_log_id" TEXT NOT NULL,
  "undo_audit_log_id" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT "audit_undos_pkey" PRIMARY KEY (id),
  CONSTRAINT "audit_undos_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE,
  CONSTRAINT "audit_undos_store_id_transaction_id_key" UNIQUE (store_id, transaction_id)
) STRICT;

CREATE TABLE "business_day_closings" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "business_date" TEXT NOT NULL,
  "cycle_no" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'CLOSED' CHECK ("status" IN ('CLOSED', 'CANCELLED')),
  "is_forced" INTEGER NOT NULL DEFAULT 0 CHECK ("is_forced" IN (0,1)),
  "force_reason" TEXT,
  "warning_snapshot_json" TEXT NOT NULL CHECK ("warning_snapshot_json" IS NULL OR json_valid("warning_snapshot_json")),
  "totals_snapshot_json" TEXT NOT NULL CHECK ("totals_snapshot_json" IS NULL OR json_valid("totals_snapshot_json")),
  "closed_by" TEXT NOT NULL,
  "closed_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "cancelled_by" TEXT,
  "cancelled_at" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "business_day_closings_pkey" PRIMARY KEY (id),
  CONSTRAINT "business_day_closings_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "closing_delivery_agents" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "store_id" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "token_prefix" TEXT NOT NULL,
  "last_seen_at" TEXT,
  "last_status_json" TEXT CHECK ("last_status_json" IS NULL OR json_valid("last_status_json")),
  "revoked_at" TEXT,
  "created_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT "closing_delivery_agents_pkey" PRIMARY KEY (id),
  CONSTRAINT "closing_delivery_agents_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "daily_boards" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "business_date" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "ranked_at" TEXT,
  "ranking_explanation" TEXT CHECK ("ranking_explanation" IS NULL OR json_valid("ranking_explanation")),
  "weekly_dispatch_applied_at" TEXT,
  "full_time_order" TEXT CHECK ("full_time_order" IS NULL OR json_valid("full_time_order")),
  "full_time_order_override" TEXT CHECK ("full_time_order_override" IS NULL OR json_valid("full_time_order_override")),
  "ranking_pending" INTEGER NOT NULL DEFAULT 0 CHECK ("ranking_pending" IN (0,1)),
  CONSTRAINT "daily_boards_pkey" PRIMARY KEY (id),
  CONSTRAINT "daily_boards_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "daily_cash_settlements" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "business_date" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "cash_service_cents" INTEGER NOT NULL,
  "cash_tip_cents" INTEGER NOT NULL,
  "cash_received_cents" INTEGER NOT NULL,
  "cash_allocated_service_wage_cents" INTEGER NOT NULL,
  "cash_acquired_service_wage_cents" INTEGER NOT NULL,
  "cash_wage_shortfall_cents" INTEGER NOT NULL,
  "cash_retained_cents" INTEGER NOT NULL,
  "cash_to_submit_to_store_cents" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'UNSETTLED' CHECK ("status" IN ('UNSETTLED', 'SETTLED')),
  "note" TEXT NOT NULL DEFAULT '',
  "settled_by" TEXT,
  "settled_at" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "daily_settlement_enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("daily_settlement_enabled" IN (0,1)),
  "additional_service_wage_paid_cents" INTEGER NOT NULL DEFAULT 0,
  "non_cash_tip_paid_cents" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "daily_cash_settlements_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "daily_cash_settlements_pkey" PRIMARY KEY (id),
  CONSTRAINT "daily_cash_settlements_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "daily_cash_settlements_valid_totals" CHECK (((cash_service_cents >= 0) AND (cash_tip_cents >= 0) AND (cash_received_cents >= 0) AND (cash_allocated_service_wage_cents >= 0) AND (cash_acquired_service_wage_cents >= 0) AND (cash_wage_shortfall_cents >= 0) AND (cash_retained_cents >= 0) AND (cash_to_submit_to_store_cents >= 0) AND (cash_received_cents = (cash_service_cents + cash_tip_cents)) AND (cash_retained_cents = (cash_acquired_service_wage_cents + cash_tip_cents)) AND (cash_to_submit_to_store_cents = (cash_service_cents - cash_acquired_service_wage_cents)) AND (cash_wage_shortfall_cents = (cash_allocated_service_wage_cents - cash_acquired_service_wage_cents)))),
  CONSTRAINT "daily_full_settlement_amounts_check" CHECK (((additional_service_wage_paid_cents >= 0) AND (non_cash_tip_paid_cents >= 0) AND (daily_settlement_enabled OR ((additional_service_wage_paid_cents = 0) AND (non_cash_tip_paid_cents = 0)))))
) STRICT;

CREATE TABLE "daily_employee_rows" (
  "id" TEXT NOT NULL,
  "board_id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "position" TEXT NOT NULL CHECK (length("position")=21 AND "position" NOT GLOB '*[^0-9]*' AND "position" BETWEEN '000000000000000000001' AND '199999999999999999999'),
  "is_hidden" INTEGER NOT NULL DEFAULT 0 CHECK ("is_hidden" IN (0,1)),
  "added_by" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "daily_employee_rows_board_id_fkey" FOREIGN KEY (board_id) REFERENCES daily_boards(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "daily_employee_rows_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "daily_employee_rows_pkey" PRIMARY KEY (id)
) STRICT;

CREATE TABLE "discount_items" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "short_name" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL,
  "position" INTEGER NOT NULL,
  "is_enabled" INTEGER NOT NULL DEFAULT 1 CHECK ("is_enabled" IN (0,1)),
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "rate_bps" INTEGER,
  CONSTRAINT "discount_items_non_negative_amount" CHECK ((amount_cents >= 0)),
  CONSTRAINT "discount_items_pkey" PRIMARY KEY (id),
  CONSTRAINT "discount_items_rate_bps_range" CHECK (((rate_bps IS NULL) OR ((rate_bps >= 0) AND (rate_bps <= 10000)))),
  CONSTRAINT "discount_items_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "dispatch_sms_deliveries" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "target_date" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'QUEUED' CHECK ("status" IN ('QUEUED', 'CLAIMED', 'SENT', 'FAILED', 'CANCELLED')),
  "recipient_phone_e164" TEXT NOT NULL CHECK (length("recipient_phone_e164") <= 16),
  "body" TEXT,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "lease_token" TEXT,
  "lease_expires_at" TEXT,
  "dispatch_started_at" TEXT,
  "next_attempt_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "last_error_code" TEXT,
  "last_error" TEXT,
  "sent_at" TEXT,
  "delivery_status" TEXT,
  "delivery_message_guid" TEXT,
  "delivery_error_code" INTEGER,
  "delivery_service" TEXT,
  "delivery_checked_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "dispatch_sms_deliveries_pkey" PRIMARY KEY (id),
  CONSTRAINT "dispatch_sms_deliveries_recipient_phone_e164_check" CHECK (length(recipient_phone_e164) BETWEEN 8 AND 16 AND recipient_phone_e164 GLOB '+[1-9]*' AND substr(recipient_phone_e164,2) NOT GLOB '*[^0-9]*'),
  CONSTRAINT "dispatch_sms_deliveries_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "dispatch_sms_settings" (
  "store_id" TEXT NOT NULL,
  "enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("enabled" IN (0,1)),
  "send_time_local" TEXT NOT NULL CHECK (length("send_time_local") <= 5),
  "phone_e164" TEXT CHECK (length("phone_e164") <= 16),
  "start_on_date" TEXT,
  CONSTRAINT "dispatch_sms_settings_check" CHECK (((NOT enabled) OR ((phone_e164 IS NOT NULL) AND (start_on_date IS NOT NULL)))),
  CONSTRAINT "dispatch_sms_settings_phone_e164_check" CHECK (length(phone_e164) BETWEEN 8 AND 16 AND phone_e164 GLOB '+[1-9]*' AND substr(phone_e164,2) NOT GLOB '*[^0-9]*'),
  CONSTRAINT "dispatch_sms_settings_pkey" PRIMARY KEY (store_id),
  CONSTRAINT "dispatch_sms_settings_send_time_local_check" CHECK (send_time_local GLOB '[0-2][0-9]:[0-5][0-9]' AND substr(send_time_local,1,2) <= '23'),
  CONSTRAINT "dispatch_sms_settings_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "domain_outbox" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "store_id" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "aggregate_type" TEXT NOT NULL,
  "aggregate_id" TEXT NOT NULL,
  "payload_json" TEXT NOT NULL CHECK ("payload_json" IS NULL OR json_valid("payload_json")),
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'PUBLISHED', 'FAILED')),
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "published_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT "domain_outbox_pkey" PRIMARY KEY (id),
  CONSTRAINT "domain_outbox_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "employee_closing_deliveries" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "store_id" TEXT NOT NULL,
  "closing_id" TEXT,
  "membership_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('INITIAL', 'RESEND')),
  "status" TEXT NOT NULL DEFAULT 'QUEUED' CHECK ("status" IN ('QUEUED', 'CLAIMED', 'SENT', 'FAILED', 'CANCELLED')),
  "recipient_phone_e164" TEXT NOT NULL,
  "locale" TEXT NOT NULL CHECK ("locale" IN ('zh_CN', 'en_US')),
  "snapshot_json" TEXT NOT NULL CHECK ("snapshot_json" IS NULL OR json_valid("snapshot_json")),
  "queued_by" TEXT NOT NULL,
  "request_key" TEXT,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "lease_token" TEXT,
  "lease_expires_at" TEXT,
  "next_attempt_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "last_error_code" TEXT,
  "last_error" TEXT,
  "sent_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "business_date" TEXT NOT NULL,
  "delivery_status" TEXT,
  "delivery_message_guid" TEXT,
  "delivery_error_code" INTEGER,
  "delivery_service" TEXT,
  "delivery_checked_at" TEXT,
  "dispatch_started_at" TEXT,
  CONSTRAINT "employee_closing_deliveries_closing_id_fkey" FOREIGN KEY (closing_id) REFERENCES business_day_closings(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "employee_closing_deliveries_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "employee_closing_deliveries_pkey" PRIMARY KEY (id),
  CONSTRAINT "employee_closing_deliveries_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "employee_daily_snapshot_shares" (
  "delivery_id" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL,
  "month_to_date_json" TEXT NOT NULL CHECK ("month_to_date_json" IS NULL OR json_valid("month_to_date_json")),
  CONSTRAINT "employee_daily_snapshot_shares_delivery_id_fkey" FOREIGN KEY (delivery_id) REFERENCES employee_closing_deliveries(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "employee_daily_snapshot_shares_pkey" PRIMARY KEY (delivery_id),
  CONSTRAINT "employee_daily_snapshot_shares_token_hash_key" UNIQUE (token_hash)
) STRICT;

CREATE TABLE "employee_default_commissions" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "commission_bps" INTEGER NOT NULL,
  "effective_from" TEXT NOT NULL,
  "effective_to" TEXT,
  "created_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT "employee_default_commissions_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "employee_default_commissions_pkey" PRIMARY KEY (id),
  CONSTRAINT "employee_default_commissions_valid_values" CHECK ((((commission_bps >= 0) AND (commission_bps <= 10000)) AND ((effective_to IS NULL) OR (effective_to > effective_from))))
) STRICT;

CREATE TABLE "employee_item_commissions" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "item_type" TEXT NOT NULL CHECK ("item_type" IN ('SERVICE', 'ADDON')),
  "item_id" TEXT NOT NULL,
  "commission_bps" INTEGER NOT NULL,
  "effective_from" TEXT NOT NULL,
  "effective_to" TEXT,
  "created_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT "employee_item_commissions_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "employee_item_commissions_pkey" PRIMARY KEY (id),
  CONSTRAINT "employee_item_commissions_valid_values" CHECK ((((commission_bps >= 0) AND (commission_bps <= 10000)) AND ((effective_to IS NULL) OR (effective_to > effective_from))))
) STRICT;

CREATE TABLE "employee_settlement_deliveries" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "membership_id" TEXT,
  "period_start" TEXT NOT NULL,
  "period_end" TEXT NOT NULL,
  "payment_scope" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'QUEUED' CHECK ("status" IN ('QUEUED', 'CLAIMED', 'SENT', 'FAILED', 'CANCELLED')),
  "recipient_phone_e164" TEXT NOT NULL,
  "locale" TEXT NOT NULL CHECK ("locale" IN ('zh_CN', 'en_US')),
  "snapshot_json" TEXT NOT NULL CHECK ("snapshot_json" IS NULL OR json_valid("snapshot_json")),
  "queued_by" TEXT NOT NULL,
  "request_key" TEXT NOT NULL,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "lease_token" TEXT,
  "lease_expires_at" TEXT,
  "next_attempt_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "summary_sent_at" TEXT,
  "detail_sent_at" TEXT,
  "last_error_code" TEXT,
  "last_error" TEXT,
  "sent_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "document_type" TEXT NOT NULL DEFAULT 'RANGE_SETTLEMENT',
  "amount_type" TEXT NOT NULL DEFAULT 'ALL',
  "delivery_status" TEXT,
  "delivery_message_guid" TEXT,
  "delivery_error_code" INTEGER,
  "delivery_service" TEXT,
  "delivery_checked_at" TEXT,
  "dispatch_started_at" TEXT,
  "send_round" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "employee_settlement_deliveries_document_type_check" CHECK ((document_type IN ('RANGE_SETTLEMENT', 'EMPLOYEE_SUMMARY'))),
  CONSTRAINT "employee_settlement_deliveries_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "employee_settlement_deliveries_pkey" PRIMARY KEY (id),
  CONSTRAINT "employee_settlement_deliveries_scope_check" CHECK ((payment_scope IN ('CASH', 'NON_CASH', 'ALL'))),
  CONSTRAINT "employee_settlement_deliveries_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "settlement_delivery_amount_type_check" CHECK ((amount_type IN ('ALL', 'SERVICE', 'TIP')))
) STRICT;

CREATE TABLE "employee_settlement_shares" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "snapshot_json" TEXT NOT NULL CHECK ("snapshot_json" IS NULL OR json_valid("snapshot_json")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "expires_at" TEXT NOT NULL,
  CONSTRAINT "employee_settlement_shares_pkey" PRIMARY KEY (id),
  CONSTRAINT "employee_settlement_shares_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE,
  CONSTRAINT "employee_settlement_shares_token_hash_key" UNIQUE (token_hash)
) STRICT;

CREATE TABLE "expense_items" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "name" TEXT NOT NULL CHECK (length("name") <= 100),
  "note" TEXT NOT NULL DEFAULT '',
  "kind" TEXT NOT NULL CHECK (length("kind") <= 16),
  "occurred_on" TEXT,
  "amount_cents" INTEGER,
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "expense_items_kind_check" CHECK (((((kind) = 'ONCE') AND (occurred_on IS NOT NULL) AND (amount_cents >= 0)) OR (((kind) = 'RECURRING') AND (occurred_on IS NULL) AND (amount_cents IS NULL)))),
  CONSTRAINT "expense_items_once_amount_required" CHECK ((((kind) <> 'ONCE') OR (amount_cents IS NOT NULL))),
  CONSTRAINT "expense_items_pkey" PRIMARY KEY (id),
  CONSTRAINT "expense_items_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "expense_period_overrides" (
  "id" TEXT NOT NULL,
  "rule_id" TEXT NOT NULL,
  "period_start" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL,
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "expense_period_overrides_amount_check" CHECK ((amount_cents >= 0)),
  CONSTRAINT "expense_period_overrides_pkey" PRIMARY KEY (id),
  CONSTRAINT "expense_period_overrides_rule_id_fkey" FOREIGN KEY (rule_id) REFERENCES expense_rule_revisions(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "expense_rule_revisions" (
  "id" TEXT NOT NULL,
  "item_id" TEXT NOT NULL,
  "start_date" TEXT NOT NULL,
  "end_exclusive" TEXT,
  "unit" TEXT NOT NULL CHECK (length("unit") <= 8),
  "interval" INTEGER NOT NULL,
  "amount_mode" TEXT NOT NULL CHECK (length("amount_mode") <= 8),
  "amount_cents" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "default_amount_from" TEXT NOT NULL,
  CONSTRAINT "expense_default_amount_boundary_check" CHECK (default_amount_from >= start_date AND CASE WHEN unit = 'DAY'
  THEN CAST(julianday(default_amount_from) - julianday(start_date) AS INTEGER) % "interval" = 0
  ELSE strftime('%d', default_amount_from) = '01'
    AND ((CAST(strftime('%Y', default_amount_from) AS INTEGER) - CAST(strftime('%Y', start_date) AS INTEGER)) * 12
      + CAST(strftime('%m', default_amount_from) AS INTEGER) - CAST(strftime('%m', start_date) AS INTEGER)) % "interval" = 0 END),
  CONSTRAINT "expense_rule_revisions_item_id_fkey" FOREIGN KEY (item_id) REFERENCES expense_items(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "expense_rule_revisions_pkey" PRIMARY KEY (id),
  CONSTRAINT "expense_rule_revisions_values_check" CHECK ((((unit) IN ('DAY', 'MONTH')) AND (("interval" >= 1) AND ("interval" <= 1200)) AND ((amount_mode) IN ('FIXED', 'BUDGET')) AND (amount_cents >= 0) AND ((end_exclusive IS NULL) OR (end_exclusive >= start_date)) AND (((unit) <> 'MONTH') OR (CAST(strftime('%d', start_date) AS INTEGER) = (1)))))
) STRICT;

CREATE TABLE "gift_card_sales" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "store_id" TEXT NOT NULL,
  "business_date" TEXT NOT NULL,
  "serial_number" TEXT NOT NULL,
  "serial_number_normalized" TEXT NOT NULL,
  "cash_cents" INTEGER NOT NULL DEFAULT 0,
  "card_cents" INTEGER NOT NULL DEFAULT 0,
  "amount_cents" INTEGER NOT NULL,
  "operator_membership_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "face_value_cents" INTEGER NOT NULL,
  "discount_threshold_cents" INTEGER NOT NULL DEFAULT 0,
  "discount_rate_bps" INTEGER NOT NULL DEFAULT 0,
  "discount_cents" INTEGER NOT NULL DEFAULT 0,
  "is_online" INTEGER NOT NULL DEFAULT 0 CHECK ("is_online" IN (0,1)),
  CONSTRAINT "gift_card_sales_operator_membership_id_fkey" FOREIGN KEY (operator_membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "gift_card_sales_pkey" PRIMARY KEY (id),
  CONSTRAINT "gift_card_sales_serial_not_blank" CHECK ((length(trim(serial_number_normalized)) > 0)),
  CONSTRAINT "gift_card_sales_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "gift_card_sales_valid_amounts" CHECK (((face_value_cents > 0) AND (discount_threshold_cents >= 0) AND (discount_rate_bps >= 0) AND (discount_rate_bps < 10000) AND (discount_cents >= 0) AND (discount_cents < face_value_cents) AND (cash_cents >= 0) AND (card_cents >= 0) AND (amount_cents > 0) AND (amount_cents = (cash_cents + card_cents))))
) STRICT;

CREATE TABLE "idempotency_requests" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "route" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "response_code" INTEGER,
  "response_json" TEXT CHECK ("response_json" IS NULL OR json_valid("response_json")),
  "expires_at" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "idempotency_requests_pkey" PRIMARY KEY (id),
  CONSTRAINT "idempotency_requests_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "lost_customers" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "store_id" TEXT NOT NULL,
  "business_date" TEXT NOT NULL,
  "occurred_time" TEXT NOT NULL CHECK (length("occurred_time") <= 5),
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "note" TEXT NOT NULL DEFAULT '' CHECK (length("note") <= 500),
  "customer_count" INTEGER NOT NULL DEFAULT 1,
  "is_walk_in" INTEGER NOT NULL DEFAULT 0 CHECK ("is_walk_in" IN (0,1)),
  CONSTRAINT "lost_customers_customer_count_check" CHECK (((customer_count >= 1) AND (customer_count <= 999))),
  CONSTRAINT "lost_customers_occurred_time_format" CHECK (occurred_time GLOB '[0-2][0-9]:[0-5][0-9]' AND substr(occurred_time,1,2) <= '23'),
  CONSTRAINT "lost_customers_pkey" PRIMARY KEY (id),
  CONSTRAINT "lost_customers_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "payment_breakdowns" (
  "id" TEXT NOT NULL,
  "work_record_id" TEXT NOT NULL,
  "cash_service_cents" INTEGER,
  "card_service_cents" INTEGER,
  "cash_tip_cents" INTEGER,
  "card_tip_cents" INTEGER,
  "confirmed_at" TEXT,
  "confirmed_by" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "gift_card_serial_number" TEXT,
  "gift_card_service_cents" INTEGER,
  "gift_card_tip_cents" INTEGER,
  "gift_card_is_online" INTEGER NOT NULL DEFAULT 0 CHECK ("gift_card_is_online" IN (0,1)),
  CONSTRAINT "payment_breakdowns_confirmed_complete" CHECK (((confirmed_at IS NULL) OR ((cash_service_cents IS NOT NULL) AND (card_service_cents IS NOT NULL) AND (gift_card_service_cents IS NOT NULL) AND (cash_tip_cents IS NOT NULL) AND (card_tip_cents IS NOT NULL) AND (gift_card_tip_cents IS NOT NULL) AND ((((gift_card_service_cents + gift_card_tip_cents) = 0) AND (gift_card_serial_number IS NULL)) OR (((gift_card_service_cents + gift_card_tip_cents) > 0) AND (gift_card_serial_number IS NOT NULL) AND (length(trim(gift_card_serial_number)) > 0)))))),
  CONSTRAINT "payment_breakdowns_non_negative_money" CHECK ((((cash_service_cents IS NULL) OR (cash_service_cents >= 0)) AND ((card_service_cents IS NULL) OR (card_service_cents >= 0)) AND ((gift_card_service_cents IS NULL) OR (gift_card_service_cents >= 0)) AND ((cash_tip_cents IS NULL) OR (cash_tip_cents >= 0)) AND ((card_tip_cents IS NULL) OR (card_tip_cents >= 0)) AND ((gift_card_tip_cents IS NULL) OR (gift_card_tip_cents >= 0)))),
  CONSTRAINT "payment_breakdowns_online_gift_card_identifier" CHECK (((NOT gift_card_is_online) OR ((gift_card_serial_number IS NOT NULL) AND (length(trim(gift_card_serial_number)) > 0)))),
  CONSTRAINT "payment_breakdowns_pkey" PRIMARY KEY (id),
  CONSTRAINT "payment_breakdowns_work_record_id_fkey" FOREIGN KEY (work_record_id) REFERENCES work_records(id) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE TABLE "payroll_settlement_confirmations" (
  "payroll_settlement_id" TEXT NOT NULL,
  "unsettled_cents" INTEGER NOT NULL,
  "deduction_cents" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "amount_based" INTEGER NOT NULL DEFAULT 0 CHECK ("amount_based" IN (0,1)),
  "payout_channel" TEXT,
  "daily_cash_only" INTEGER NOT NULL DEFAULT 0 CHECK ("daily_cash_only" IN (0,1)),
  "from_cash_handoff" INTEGER NOT NULL DEFAULT 0 CHECK ("from_cash_handoff" IN (0,1)),
  CONSTRAINT "payroll_confirmation_amounts_check" CHECK (((unsettled_cents >= 0) AND (deduction_cents >= 0) AND (deduction_cents <= unsettled_cents))),
  CONSTRAINT "payroll_confirmation_cash_handoff_check" CHECK (((NOT from_cash_handoff) OR (daily_cash_only AND amount_based AND (NOT (payout_channel IS DISTINCT FROM 'CASH'))))),
  CONSTRAINT "payroll_confirmation_ledger_fkey" FOREIGN KEY (payroll_settlement_id) REFERENCES payroll_settlements(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "payroll_daily_cash_only_valid" CHECK (((NOT daily_cash_only) OR (NOT (payout_channel IS DISTINCT FROM 'CASH')))),
  CONSTRAINT "payroll_payout_channel_valid" CHECK (((payout_channel IS NULL) OR (payout_channel IN ('CASH', 'CHECK')))),
  CONSTRAINT "payroll_settlement_confirmations_pkey" PRIMARY KEY (payroll_settlement_id)
) STRICT;

CREATE TABLE "payroll_settlements" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "settlement_date" TEXT NOT NULL,
  "period_start" TEXT NOT NULL,
  "period_end" TEXT NOT NULL,
  "service_wage_cents" INTEGER NOT NULL,
  "cash_tip_cents" INTEGER NOT NULL,
  "card_tip_cents" INTEGER NOT NULL,
  "adjustment_cents" INTEGER NOT NULL,
  "total_paid_cents" INTEGER NOT NULL,
  "payment_method" TEXT NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "payment_scope" TEXT,
  "amount_type" TEXT NOT NULL DEFAULT 'ALL',
  CONSTRAINT "payroll_amount_type_check" CHECK ((amount_type IN ('ALL', 'SERVICE', 'TIP'))),
  CONSTRAINT "payroll_settlements_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "payroll_settlements_payment_scope_valid" CHECK (((payment_scope IS NULL) OR (payment_scope IN ('CASH', 'NON_CASH', 'ALL')))),
  CONSTRAINT "payroll_settlements_pkey" PRIMARY KEY (id),
  CONSTRAINT "payroll_settlements_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "payroll_settlements_valid_values" CHECK (((period_end >= period_start) AND (service_wage_cents >= 0) AND (cash_tip_cents >= 0) AND (card_tip_cents >= 0) AND (total_paid_cents = (((service_wage_cents + cash_tip_cents) + card_tip_cents) + adjustment_cents))))
) STRICT;

CREATE TABLE "service_item_price_options" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "service_item_id" TEXT NOT NULL,
  "duration_minutes" INTEGER NOT NULL,
  "price_cents" INTEGER NOT NULL,
  "position" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "automatic_discount_amount_cents" INTEGER,
  "automatic_discount_rate_bps" INTEGER,
  "price_option_label" TEXT CHECK (length("price_option_label") <= 60),
  CONSTRAINT "service_item_price_options_pkey" PRIMARY KEY (id),
  CONSTRAINT "service_item_price_options_service_item_id_fkey" FOREIGN KEY (service_item_id) REFERENCES service_items(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "service_item_price_options_valid_automatic_discount" CHECK ((((automatic_discount_amount_cents IS NULL) OR ((automatic_discount_amount_cents >= 0) AND (automatic_discount_amount_cents <= price_cents))) AND ((automatic_discount_rate_bps IS NULL) OR ((automatic_discount_rate_bps >= 0) AND (automatic_discount_rate_bps <= 10000))) AND ((automatic_discount_amount_cents IS NULL) OR (automatic_discount_rate_bps IS NULL)))),
  CONSTRAINT "service_item_price_options_valid_values" CHECK ((((duration_minutes >= 1) AND (duration_minutes <= 720)) AND (price_cents >= 0)))
) STRICT;

CREATE TABLE "service_items" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "short_name" TEXT NOT NULL,
  "duration_minutes" INTEGER NOT NULL,
  "price_cents" INTEGER NOT NULL,
  "default_commission_bps" INTEGER,
  "position" INTEGER NOT NULL,
  "is_enabled" INTEGER NOT NULL DEFAULT 1 CHECK ("is_enabled" IN (0,1)),
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "service_items_pkey" PRIMARY KEY (id),
  CONSTRAINT "service_items_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "service_items_valid_values" CHECK ((((duration_minutes >= 1) AND (duration_minutes <= 720)) AND (price_cents >= 0) AND ((default_commission_bps IS NULL) OR ((default_commission_bps >= 0) AND (default_commission_bps <= 10000)))))
) STRICT;

CREATE TABLE "shifts" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "business_date" TEXT NOT NULL,
  "clock_in_at" TEXT NOT NULL,
  "clock_out_at" TEXT,
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "shifts_end_not_before_start" CHECK (((clock_out_at IS NULL) OR (clock_out_at >= clock_in_at))),
  CONSTRAINT "shifts_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "shifts_pkey" PRIMARY KEY (id),
  CONSTRAINT "shifts_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "store_data_import_previews" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "checksum" TEXT NOT NULL,
  "target_fingerprint" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL,
  "recovery_downloaded_at" TEXT,
  "idempotency_key" TEXT,
  "result_json" TEXT CHECK ("result_json" IS NULL OR json_valid("result_json")),
  CONSTRAINT "store_data_import_previews_pkey" PRIMARY KEY (id)
) STRICT;

CREATE TABLE "store_join_requests" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "requested_display_name" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  "reviewed_by" TEXT,
  "reviewed_at" TEXT,
  "review_note" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "store_join_requests_pkey" PRIMARY KEY (id),
  CONSTRAINT "store_join_requests_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "store_join_requests_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "store_memberships" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "user_id" TEXT,
  "role" TEXT NOT NULL CHECK ("role" IN ('OWNER', 'MANAGER', 'EMPLOYEE')),
  "display_name" TEXT NOT NULL,
  "display_name_normalized" TEXT NOT NULL,
  "is_service_provider" INTEGER NOT NULL DEFAULT 1 CHECK ("is_service_provider" IN (0,1)),
  "default_commission_bps" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE', 'INACTIVE', 'DELETED')),
  "joined_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "left_at" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "closing_delivery_enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("closing_delivery_enabled" IN (0,1)),
  "closing_delivery_phone_e164" TEXT,
  "closing_image_locale" TEXT CHECK ("closing_image_locale" IN ('zh_CN', 'en_US')),
  "employment_type" TEXT CHECK ("employment_type" IN ('FULL_TIME', 'PART_TIME')),
  "daily_settlement_enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("daily_settlement_enabled" IN (0,1)),
  CONSTRAINT "memberships_commission_range" CHECK (((default_commission_bps IS NULL) OR ((default_commission_bps >= 0) AND (default_commission_bps <= 10000)))),
  CONSTRAINT "store_memberships_pkey" PRIMARY KEY (id),
  CONSTRAINT "store_memberships_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "store_memberships_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE TABLE "stores" (
  "id" TEXT NOT NULL,
  "store_code" TEXT NOT NULL CHECK (length("store_code") <= 6),
  "name" TEXT NOT NULL,
  "timezone" TEXT NOT NULL,
  "business_cutoff_local" TEXT NOT NULL CHECK (length("business_cutoff_local") <= 5),
  "global_commission_bps" INTEGER NOT NULL,
  "owner_membership_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SETUP' CHECK ("status" IN ('SETUP', 'ACTIVE', 'DELETED')),
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "monday_thursday_auto_discount_enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("monday_thursday_auto_discount_enabled" IN (0,1)),
  "monday_thursday_auto_discount_threshold_cents" INTEGER NOT NULL DEFAULT 0,
  "monday_thursday_auto_discount_amount_cents" INTEGER NOT NULL DEFAULT 0,
  "gift_card_next_serial_number" INTEGER NOT NULL DEFAULT 1001,
  "gift_card_auto_discount_enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("gift_card_auto_discount_enabled" IN (0,1)),
  "gift_card_auto_discount_threshold_cents" INTEGER NOT NULL DEFAULT 0,
  "gift_card_auto_discount_bps" INTEGER NOT NULL DEFAULT 0,
  "closing_default_locale" TEXT NOT NULL DEFAULT 'zh_CN' CHECK ("closing_default_locale" IN ('zh_CN', 'en_US')),
  "automatic_dispatch_enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("automatic_dispatch_enabled" IN (0,1)),
  "work_bot_instructions" TEXT NOT NULL DEFAULT '',
  "work_bot_instructions_version" INTEGER NOT NULL DEFAULT 1,
  "weekly_dispatch_json" TEXT CHECK ("weekly_dispatch_json" IS NULL OR json_valid("weekly_dispatch_json")),
  "weekly_dispatch_effective_from" TEXT,
  "cash_settlement_enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("cash_settlement_enabled" IN (0,1)),
  "cash_settlement_cycle" TEXT NOT NULL DEFAULT 'WEEKLY' CHECK (length("cash_settlement_cycle") <= 7),
  "cash_reset_weekday" INTEGER NOT NULL DEFAULT 1,
  "cash_reset_month_day" INTEGER NOT NULL DEFAULT 1,
  "cash_reset_amount_cents" INTEGER NOT NULL DEFAULT 0,
  "dispatch_rule_id" TEXT,
  "payroll_payout_rules" TEXT CHECK ("payroll_payout_rules" IS NULL OR json_valid("payroll_payout_rules")),
  "exclude_highlighted_from_dispatch" INTEGER NOT NULL DEFAULT 0 CHECK ("exclude_highlighted_from_dispatch" IN (0,1)),
  CONSTRAINT "stores_business_cutoff_format" CHECK (business_cutoff_local GLOB '[0-2][0-9]:[0-5][0-9]' AND substr(business_cutoff_local,1,2) <= '23'),
  CONSTRAINT "stores_cash_reset_amount_check" CHECK (((cash_reset_amount_cents >= 0) AND (cash_reset_amount_cents <= 9007199254740991))),
  CONSTRAINT "stores_cash_reset_month_day_check" CHECK (((cash_reset_month_day >= 1) AND (cash_reset_month_day <= 31))),
  CONSTRAINT "stores_cash_reset_weekday_check" CHECK (((cash_reset_weekday >= 1) AND (cash_reset_weekday <= 7))),
  CONSTRAINT "stores_cash_settlement_cycle_check" CHECK (((cash_settlement_cycle) IN ('WEEKLY', 'MONTHLY'))),
  CONSTRAINT "stores_code_six_digits" CHECK (length(store_code) = 6 AND store_code NOT GLOB '*[^0-9]*'),
  CONSTRAINT "stores_commission_range" CHECK (((global_commission_bps >= 0) AND (global_commission_bps <= 10000))),
  CONSTRAINT "stores_gift_card_auto_discount_valid" CHECK ((((gift_card_auto_discount_enabled = false) AND (gift_card_auto_discount_threshold_cents = 0) AND (gift_card_auto_discount_bps = 0)) OR ((gift_card_auto_discount_enabled = true) AND (gift_card_auto_discount_threshold_cents > 0) AND (gift_card_auto_discount_bps > 0) AND (gift_card_auto_discount_bps < 10000)))),
  CONSTRAINT "stores_gift_card_next_serial_number_valid" CHECK ((gift_card_next_serial_number >= 1001)),
  CONSTRAINT "stores_monday_thursday_auto_discount_valid" CHECK (((monday_thursday_auto_discount_threshold_cents >= 0) AND (monday_thursday_auto_discount_amount_cents >= 0) AND ((NOT monday_thursday_auto_discount_enabled) OR ((monday_thursday_auto_discount_threshold_cents > 0) AND (monday_thursday_auto_discount_amount_cents > 0) AND (monday_thursday_auto_discount_amount_cents <= monday_thursday_auto_discount_threshold_cents))))),
  CONSTRAINT "stores_owner_membership_id_fkey" FOREIGN KEY (owner_membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT "stores_pkey" PRIMARY KEY (id)
) STRICT;

CREATE TABLE "users" (
  "id" TEXT NOT NULL,
  "firebase_uid" TEXT NOT NULL,
  "phone_e164" TEXT NOT NULL,
  "first_name" TEXT,
  "last_name" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE', 'DISABLED')),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "password_hash" TEXT,
  CONSTRAINT "users_pkey" PRIMARY KEY (id)
) STRICT;

CREATE TABLE "work_bot_aliases" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "store_id" TEXT NOT NULL,
  "alias" TEXT NOT NULL CHECK (length("alias") <= 80),
  "alias_normalized" TEXT NOT NULL CHECK (length("alias_normalized") <= 80),
  "service_item_id" TEXT NOT NULL,
  "duration_minutes" INTEGER NOT NULL,
  "is_enabled" INTEGER NOT NULL DEFAULT 1 CHECK ("is_enabled" IN (0,1)),
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "work_bot_aliases_pkey" PRIMARY KEY (id),
  CONSTRAINT "work_bot_aliases_service_item_id_fkey" FOREIGN KEY (service_item_id) REFERENCES service_items(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "work_bot_aliases_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE TABLE "work_bot_group_bindings" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "platform" TEXT NOT NULL CHECK (length("platform") <= 32),
  "bot_id" TEXT NOT NULL CHECK (length("bot_id") <= 255),
  "group_id" TEXT NOT NULL CHECK (length("group_id") <= 255),
  "store_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  CONSTRAINT "work_bot_group_bindings_pkey" PRIMARY KEY (id),
  CONSTRAINT "work_bot_group_bindings_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE TABLE "work_bot_member_bindings" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "group_binding_id" TEXT NOT NULL,
  "sender_id" TEXT NOT NULL CHECK (length("sender_id") <= 255),
  "membership_id" TEXT NOT NULL,
  "active_work_record_id" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "verified_at" TEXT,
  CONSTRAINT "work_bot_member_bindings_active_work_record_id_fkey" FOREIGN KEY (active_work_record_id) REFERENCES work_records(id) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT "work_bot_member_bindings_group_binding_id_fkey" FOREIGN KEY (group_binding_id) REFERENCES work_bot_group_bindings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "work_bot_member_bindings_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "work_bot_member_bindings_pkey" PRIMARY KEY (id)
) STRICT;

CREATE TABLE "work_bot_operations" (
  "id" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))),
  "platform" TEXT NOT NULL CHECK (length("platform") <= 32),
  "bot_id" TEXT NOT NULL CHECK (length("bot_id") <= 255),
  "group_id" TEXT NOT NULL CHECK (length("group_id") <= 255),
  "sender_id" TEXT NOT NULL CHECK (length("sender_id") <= 255),
  "message_id" TEXT NOT NULL CHECK (length("message_id") <= 255),
  "group_binding_id" TEXT,
  "store_id" TEXT,
  "work_record_id" TEXT,
  "intent" TEXT NOT NULL CHECK (length("intent") <= 32),
  "outcome" TEXT NOT NULL CHECK (length("outcome") <= 48),
  "raw_text" TEXT NOT NULL CHECK (length("raw_text") <= 1000),
  "parsed_json" TEXT CHECK ("parsed_json" IS NULL OR json_valid("parsed_json")),
  "reply" TEXT NOT NULL,
  "error_code" TEXT CHECK (length("error_code") <= 100),
  "occurred_at" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT "work_bot_operations_group_binding_id_fkey" FOREIGN KEY (group_binding_id) REFERENCES work_bot_group_bindings(id) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT "work_bot_operations_pkey" PRIMARY KEY (id),
  CONSTRAINT "work_bot_operations_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT "work_bot_operations_work_record_id_fkey" FOREIGN KEY (work_record_id) REFERENCES work_records(id) ON UPDATE CASCADE ON DELETE SET NULL
) STRICT;

CREATE TABLE "work_record_addon_snapshots" (
  "id" TEXT NOT NULL,
  "work_record_id" TEXT NOT NULL,
  "source_addon_item_id" TEXT,
  "is_custom" INTEGER NOT NULL CHECK ("is_custom" IN (0,1)),
  "name" TEXT NOT NULL,
  "short_name" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL,
  "duration_minutes" INTEGER,
  "commission_bps" INTEGER NOT NULL,
  "commission_source" TEXT NOT NULL,
  "wage_cents" INTEGER NOT NULL,
  "position" INTEGER NOT NULL,
  CONSTRAINT "work_record_addon_snapshots_pkey" PRIMARY KEY (id),
  CONSTRAINT "work_record_addon_snapshots_valid_values" CHECK (((amount_cents >= 0) AND ((duration_minutes IS NULL) OR ((duration_minutes >= 0) AND (duration_minutes <= 720))) AND ((commission_bps >= 0) AND (commission_bps <= 10000)) AND (wage_cents >= 0) AND ((is_custom AND (source_addon_item_id IS NULL)) OR ((NOT is_custom) AND (source_addon_item_id IS NOT NULL))))),
  CONSTRAINT "work_record_addon_snapshots_work_record_id_fkey" FOREIGN KEY (work_record_id) REFERENCES work_records(id) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE TABLE "work_record_discount_snapshots" (
  "id" TEXT NOT NULL,
  "work_record_id" TEXT NOT NULL,
  "source_discount_item_id" TEXT,
  "is_custom" INTEGER NOT NULL CHECK ("is_custom" IN (0,1)),
  "name" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL,
  "position" INTEGER NOT NULL,
  "is_automatic" INTEGER NOT NULL DEFAULT 0 CHECK ("is_automatic" IN (0,1)),
  "rate_bps" INTEGER,
  CONSTRAINT "work_record_discount_rate_range" CHECK (((rate_bps IS NULL) OR ((rate_bps >= 0) AND (rate_bps <= 10000)))),
  CONSTRAINT "work_record_discount_snapshots_pkey" PRIMARY KEY (id),
  CONSTRAINT "work_record_discount_snapshots_valid_values" CHECK (((amount_cents >= 0) AND ((is_automatic AND (NOT is_custom) AND (source_discount_item_id IS NULL)) OR ((NOT is_automatic) AND ((is_custom AND (source_discount_item_id IS NULL)) OR ((NOT is_custom) AND (source_discount_item_id IS NOT NULL))))))),
  CONSTRAINT "work_record_discount_snapshots_work_record_id_fkey" FOREIGN KEY (work_record_id) REFERENCES work_records(id) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE TABLE "work_record_service_snapshots" (
  "id" TEXT NOT NULL,
  "work_record_id" TEXT NOT NULL,
  "source_service_item_id" TEXT,
  "is_custom" INTEGER NOT NULL CHECK ("is_custom" IN (0,1)),
  "name" TEXT NOT NULL,
  "short_name" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL,
  "duration_minutes" INTEGER NOT NULL,
  "commission_bps" INTEGER NOT NULL,
  "commission_source" TEXT NOT NULL,
  "wage_cents" INTEGER NOT NULL,
  "automatic_discount_amount_cents" INTEGER,
  "automatic_discount_rate_bps" INTEGER,
  "source_service_price_option_id" TEXT,
  "price_option_label" TEXT CHECK (length("price_option_label") <= 60),
  "catalog_price_cents" INTEGER,
  CONSTRAINT "work_record_service_snapshots_pkey" PRIMARY KEY (id),
  CONSTRAINT "work_record_service_snapshots_valid_automatic_discount" CHECK ((((automatic_discount_amount_cents IS NULL) OR (automatic_discount_amount_cents >= 0)) AND ((automatic_discount_rate_bps IS NULL) OR ((automatic_discount_rate_bps >= 0) AND (automatic_discount_rate_bps <= 10000))) AND ((automatic_discount_amount_cents IS NULL) OR (automatic_discount_rate_bps IS NULL)) AND ((NOT is_custom) OR ((automatic_discount_amount_cents IS NULL) AND (automatic_discount_rate_bps IS NULL))))),
  CONSTRAINT "work_record_service_snapshots_valid_values" CHECK (((amount_cents >= 0) AND ((duration_minutes >= 1) AND (duration_minutes <= 720)) AND ((commission_bps >= 0) AND (commission_bps <= 10000)) AND (wage_cents >= 0) AND ((is_custom AND (source_service_item_id IS NULL)) OR ((NOT is_custom) AND (source_service_item_id IS NOT NULL))))),
  CONSTRAINT "work_record_service_snapshots_work_record_id_fkey" FOREIGN KEY (work_record_id) REFERENCES work_records(id) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE TABLE "work_records" (
  "id" TEXT NOT NULL,
  "store_id" TEXT NOT NULL,
  "employee_membership_id" TEXT NOT NULL,
  "business_date" TEXT NOT NULL,
  "store_timezone_snapshot" TEXT NOT NULL,
  "business_cutoff_snapshot" TEXT NOT NULL CHECK (length("business_cutoff_snapshot") <= 5),
  "start_at" TEXT NOT NULL,
  "end_at" TEXT,
  "actual_duration_minutes" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK ("status" IN ('PENDING_PAYMENT', 'CONFIRMED', 'PLACEHOLDER')),
  "main_service_amount_cents" INTEGER NOT NULL,
  "addon_total_cents" INTEGER NOT NULL DEFAULT 0,
  "gross_fee_base_cents" INTEGER NOT NULL,
  "discount_total_cents" INTEGER NOT NULL DEFAULT 0,
  "discounted_fee_performance_cents" INTEGER NOT NULL,
  "cash_service_cents" INTEGER,
  "card_service_cents" INTEGER,
  "cash_tip_cents" INTEGER,
  "card_tip_cents" INTEGER,
  "total_tip_cents" INTEGER,
  "actual_service_collected_cents" INTEGER,
  "customer_total_paid_cents" INTEGER,
  "payment_difference_cents" INTEGER,
  "main_service_wage_cents" INTEGER NOT NULL,
  "addon_wage_cents" INTEGER NOT NULL DEFAULT 0,
  "total_large_fee_wage_cents" INTEGER NOT NULL,
  "employee_total_income_cents" INTEGER,
  "cash_allocated_service_wage_cents" INTEGER,
  "cash_acquired_service_wage_cents" INTEGER,
  "cash_wage_shortfall_cents" INTEGER,
  "tip_settled_manual_flag" INTEGER NOT NULL DEFAULT 0 CHECK ("tip_settled_manual_flag" IN (0,1)),
  "large_fee_settled_manual_flag" INTEGER NOT NULL DEFAULT 0 CHECK ("large_fee_settled_manual_flag" IN (0,1)),
  "note" TEXT NOT NULL DEFAULT '',
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TEXT,
  "deleted_by" TEXT,
  "delete_reason" TEXT,
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL,
  "manual_price_flag" INTEGER NOT NULL DEFAULT 0 CHECK ("manual_price_flag" IN (0,1)),
  "automatic_discount_suppressed" INTEGER NOT NULL DEFAULT 0 CHECK ("automatic_discount_suppressed" IN (0,1)),
  "gift_card_serial_number" TEXT,
  "gift_card_service_cents" INTEGER,
  "gift_card_tip_cents" INTEGER,
  "is_highlighted" INTEGER NOT NULL DEFAULT 0 CHECK ("is_highlighted" IN (0,1)),
  "is_dispatch_excluded" INTEGER NOT NULL DEFAULT 0 CHECK ("is_dispatch_excluded" IN (0,1)),
  "gift_card_is_online" INTEGER NOT NULL DEFAULT 0 CHECK ("gift_card_is_online" IN (0,1)),
  "customer_type" TEXT CHECK ("customer_type" IN ('NEW', 'RETURNING')),
  "handoff_recipient_membership_id" TEXT,
  "handoff_amount_cents" INTEGER,
  "handoff_paid_business_date" TEXT,
  "handoff_from_drawer" INTEGER CHECK ("handoff_from_drawer" IN (0,1)),
  CONSTRAINT "work_records_calculated_totals" CHECK (((gross_fee_base_cents = (main_service_amount_cents + addon_total_cents)) AND (discounted_fee_performance_cents = (gross_fee_base_cents - discount_total_cents)) AND (total_large_fee_wage_cents = (main_service_wage_cents + addon_wage_cents)) AND ((total_tip_cents IS NULL) OR (total_tip_cents = ((cash_tip_cents + card_tip_cents) + gift_card_tip_cents))) AND ((actual_service_collected_cents IS NULL) OR (actual_service_collected_cents = ((cash_service_cents + card_service_cents) + gift_card_service_cents))) AND ((customer_total_paid_cents IS NULL) OR (customer_total_paid_cents = (actual_service_collected_cents + total_tip_cents))) AND ((employee_total_income_cents IS NULL) OR (employee_total_income_cents = (total_large_fee_wage_cents + total_tip_cents))))),
  CONSTRAINT "work_records_confirmed_finance_complete" CHECK (((status <> 'CONFIRMED') OR ((cash_service_cents IS NOT NULL) AND (card_service_cents IS NOT NULL) AND (gift_card_service_cents IS NOT NULL) AND (cash_tip_cents IS NOT NULL) AND (card_tip_cents IS NOT NULL) AND (gift_card_tip_cents IS NOT NULL) AND (total_tip_cents IS NOT NULL) AND (actual_service_collected_cents IS NOT NULL) AND (customer_total_paid_cents IS NOT NULL) AND (employee_total_income_cents IS NOT NULL) AND (cash_allocated_service_wage_cents IS NOT NULL) AND (cash_acquired_service_wage_cents IS NOT NULL) AND (cash_wage_shortfall_cents IS NOT NULL) AND ((((gift_card_service_cents + gift_card_tip_cents) = 0) AND (gift_card_serial_number IS NULL)) OR (((gift_card_service_cents + gift_card_tip_cents) > 0) AND (gift_card_serial_number IS NOT NULL) AND (length(trim(gift_card_serial_number)) > 0)))))),
  CONSTRAINT "work_records_employee_membership_id_fkey" FOREIGN KEY (employee_membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "work_records_end_not_before_start" CHECK (((end_at IS NULL) OR (end_at >= start_at))),
  CONSTRAINT "work_records_handoff_recipient_fkey" FOREIGN KEY (handoff_recipient_membership_id) REFERENCES store_memberships(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT "work_records_handoff_split_check" CHECK (((((handoff_recipient_membership_id IS NOT NULL) + (handoff_amount_cents IS NOT NULL) + (handoff_paid_business_date IS NOT NULL) + (handoff_from_drawer IS NOT NULL)) = 0) OR ((((handoff_recipient_membership_id IS NOT NULL) + (handoff_amount_cents IS NOT NULL) + (handoff_paid_business_date IS NOT NULL) + (handoff_from_drawer IS NOT NULL)) = 4) AND (status = 'CONFIRMED') AND (handoff_recipient_membership_id <> employee_membership_id) AND ((handoff_amount_cents >= 1) AND (handoff_amount_cents <= 9007199254740991))))),
  CONSTRAINT "work_records_non_negative_money" CHECK (((main_service_amount_cents >= 0) AND (addon_total_cents >= 0) AND (gross_fee_base_cents >= 0) AND (discount_total_cents >= 0) AND (discounted_fee_performance_cents >= 0) AND (main_service_wage_cents >= 0) AND (addon_wage_cents >= 0) AND (total_large_fee_wage_cents >= 0) AND ((cash_service_cents IS NULL) OR (cash_service_cents >= 0)) AND ((card_service_cents IS NULL) OR (card_service_cents >= 0)) AND ((gift_card_service_cents IS NULL) OR (gift_card_service_cents >= 0)) AND ((cash_tip_cents IS NULL) OR (cash_tip_cents >= 0)) AND ((card_tip_cents IS NULL) OR (card_tip_cents >= 0)) AND ((gift_card_tip_cents IS NULL) OR (gift_card_tip_cents >= 0)) AND ((total_tip_cents IS NULL) OR (total_tip_cents >= 0)) AND ((actual_service_collected_cents IS NULL) OR (actual_service_collected_cents >= 0)) AND ((customer_total_paid_cents IS NULL) OR (customer_total_paid_cents >= 0)) AND ((employee_total_income_cents IS NULL) OR (employee_total_income_cents >= 0)) AND ((cash_allocated_service_wage_cents IS NULL) OR (cash_allocated_service_wage_cents >= 0)) AND ((cash_acquired_service_wage_cents IS NULL) OR (cash_acquired_service_wage_cents >= 0)) AND ((cash_wage_shortfall_cents IS NULL) OR (cash_wage_shortfall_cents >= 0)) AND ((cash_acquired_service_wage_cents IS NULL) OR (cash_allocated_service_wage_cents IS NULL) OR (cash_acquired_service_wage_cents <= cash_allocated_service_wage_cents)) AND ((cash_wage_shortfall_cents IS NULL) OR (cash_allocated_service_wage_cents IS NULL) OR (cash_acquired_service_wage_cents IS NULL) OR (cash_wage_shortfall_cents = (cash_allocated_service_wage_cents - cash_acquired_service_wage_cents))))),
  CONSTRAINT "work_records_online_gift_card_identifier" CHECK (((NOT gift_card_is_online) OR ((gift_card_serial_number IS NOT NULL) AND (length(trim(gift_card_serial_number)) > 0)))),
  CONSTRAINT "work_records_pkey" PRIMARY KEY (id),
  CONSTRAINT "work_records_placeholder_customer_type_empty" CHECK ((((status) <> 'PLACEHOLDER') OR (customer_type IS NULL))),
  CONSTRAINT "work_records_placeholder_dispatch_excluded_check" CHECK (((status <> 'PLACEHOLDER') OR (NOT is_dispatch_excluded))),
  CONSTRAINT "work_records_placeholder_empty" CHECK ((((status) <> 'PLACEHOLDER') OR ((end_at IS NULL) AND (actual_duration_minutes IS NULL) AND (main_service_amount_cents = 0) AND (addon_total_cents = 0) AND (gross_fee_base_cents = 0) AND (discount_total_cents = 0) AND (discounted_fee_performance_cents = 0) AND (main_service_wage_cents = 0) AND (addon_wage_cents = 0) AND (total_large_fee_wage_cents = 0) AND (cash_service_cents IS NULL) AND (card_service_cents IS NULL) AND (gift_card_serial_number IS NULL) AND (gift_card_service_cents IS NULL) AND (cash_tip_cents IS NULL) AND (card_tip_cents IS NULL) AND (gift_card_tip_cents IS NULL) AND (total_tip_cents IS NULL) AND (actual_service_collected_cents IS NULL) AND (customer_total_paid_cents IS NULL) AND (payment_difference_cents IS NULL) AND (employee_total_income_cents IS NULL) AND (cash_allocated_service_wage_cents IS NULL) AND (cash_acquired_service_wage_cents IS NULL) AND (cash_wage_shortfall_cents IS NULL) AND (NOT tip_settled_manual_flag) AND (NOT large_fee_settled_manual_flag) AND (NOT automatic_discount_suppressed) AND (NOT is_highlighted) AND (NOT manual_price_flag) AND (note = '')))),
  CONSTRAINT "work_records_store_id_fkey" FOREIGN KEY (store_id) REFERENCES stores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) STRICT;

CREATE INDEX addon_items_store_id_is_enabled_position_idx ON addon_items (store_id, is_enabled, "position");

CREATE INDEX ai_change_previews_store_id_user_id_status_expires_at_idx ON ai_change_previews (store_id, user_id, status, expires_at);

CREATE INDEX ai_conversations_store_id_user_id_last_message_at_idx ON ai_conversations (store_id, user_id, last_message_at);

CREATE UNIQUE INDEX ai_query_logs_conversation_id_client_message_id_key ON ai_query_logs (conversation_id, client_message_id);

CREATE INDEX ai_query_logs_conversation_id_created_at_id_idx ON ai_query_logs (conversation_id, created_at, id);

CREATE INDEX ai_query_logs_store_id_created_at_idx ON ai_query_logs (store_id, created_at);

CREATE INDEX audit_log_transactions_transaction_id_idx ON audit_log_transactions (transaction_id);

CREATE INDEX audit_logs_store_id_business_date_idx ON audit_logs (store_id, business_date);

CREATE INDEX audit_logs_store_id_created_at_idx ON audit_logs (store_id, created_at);

CREATE INDEX audit_logs_store_id_entity_type_entity_id_idx ON audit_logs (store_id, entity_type, entity_id);

CREATE UNIQUE INDEX audit_logs_store_id_origin_audit_id_key ON audit_logs (store_id, origin_audit_id);

CREATE INDEX audit_row_changes_store_id_transaction_id_id_idx ON audit_row_changes (store_id, transaction_id, id);

CREATE UNIQUE INDEX business_day_closings_one_active_cycle ON business_day_closings (store_id, business_date) WHERE (status = 'CLOSED');

CREATE UNIQUE INDEX business_day_closings_store_id_business_date_cycle_no_key ON business_day_closings (store_id, business_date, cycle_no);

CREATE INDEX business_day_closings_store_id_business_date_status_idx ON business_day_closings (store_id, business_date, status);

CREATE UNIQUE INDEX closing_delivery_agents_store_id_key ON closing_delivery_agents (store_id);

CREATE UNIQUE INDEX closing_delivery_agents_token_prefix_key ON closing_delivery_agents (token_prefix);

CREATE UNIQUE INDEX daily_boards_store_id_business_date_key ON daily_boards (store_id, business_date);

CREATE UNIQUE INDEX daily_cash_settlements_store_id_business_date_membership_id_key ON daily_cash_settlements (store_id, business_date, membership_id);

CREATE INDEX daily_cash_settlements_store_id_status_business_date_idx ON daily_cash_settlements (store_id, status, business_date);

CREATE UNIQUE INDEX daily_employee_rows_board_id_membership_id_key ON daily_employee_rows (board_id, membership_id);

CREATE INDEX daily_employee_rows_store_id_position_idx ON daily_employee_rows (store_id, "position");

CREATE INDEX discount_items_store_id_is_enabled_position_idx ON discount_items (store_id, is_enabled, "position");

CREATE INDEX dispatch_sms_deliveries_store_id_status_next_attempt_at_idx ON dispatch_sms_deliveries (store_id, status, next_attempt_at);

CREATE UNIQUE INDEX dispatch_sms_deliveries_store_id_target_date_key ON dispatch_sms_deliveries (store_id, target_date);

CREATE INDEX domain_outbox_status_created_at_idx ON domain_outbox (status, created_at);

CREATE INDEX domain_outbox_store_id_created_at_idx ON domain_outbox (store_id, created_at);

CREATE UNIQUE INDEX employee_closing_deliveries_member_request_key ON employee_closing_deliveries (store_id, business_date, membership_id, kind, request_key) WHERE (closing_id IS NULL);

CREATE INDEX employee_closing_deliveries_status_next_attempt_at_created_at_i ON employee_closing_deliveries (status, next_attempt_at, created_at);

CREATE INDEX employee_closing_deliveries_store_id_business_date_created_at_i ON employee_closing_deliveries (store_id, business_date, created_at);

CREATE INDEX employee_closing_deliveries_store_id_closing_id_created_at_idx ON employee_closing_deliveries (store_id, closing_id, created_at);

CREATE UNIQUE INDEX employee_closing_deliveries_store_id_closing_id_membership_id_k ON employee_closing_deliveries (store_id, closing_id, membership_id, kind, request_key);

CREATE INDEX employee_closing_deliveries_store_id_membership_id_created_at_i ON employee_closing_deliveries (store_id, membership_id, created_at);

CREATE INDEX employee_default_commissions_store_id_membership_id_effecti_idx ON employee_default_commissions (store_id, membership_id, effective_from);

CREATE INDEX employee_item_commissions_store_id_membership_id_item_type__idx ON employee_item_commissions (store_id, membership_id, item_type, item_id, effective_from);

CREATE INDEX employee_settlement_deliveries_status_next_attempt_at_created_a ON employee_settlement_deliveries (status, next_attempt_at, created_at);

CREATE INDEX employee_settlement_deliveries_store_id_membership_id_created_a ON employee_settlement_deliveries (store_id, membership_id, created_at);

CREATE UNIQUE INDEX employee_settlement_deliveries_store_id_request_key_key ON employee_settlement_deliveries (store_id, request_key);

CREATE INDEX employee_settlement_shares_expires_at_idx ON employee_settlement_shares (expires_at);

CREATE INDEX employee_settlement_shares_store_id_idx ON employee_settlement_shares (store_id);

CREATE INDEX expense_items_store_id_deleted_at_idx ON expense_items (store_id, deleted_at);

CREATE UNIQUE INDEX expense_period_overrides_rule_id_period_start_key ON expense_period_overrides (rule_id, period_start);

CREATE UNIQUE INDEX expense_rule_revisions_item_id_start_date_key ON expense_rule_revisions (item_id, start_date);

CREATE UNIQUE INDEX gift_card_sales_active_serial_unique ON gift_card_sales (store_id, serial_number_normalized) WHERE ((deleted_at IS NULL) AND (NOT is_online));

CREATE INDEX gift_card_sales_operator_membership_id_business_date_idx ON gift_card_sales (operator_membership_id, business_date);

CREATE INDEX gift_card_sales_store_id_business_date_created_at_idx ON gift_card_sales (store_id, business_date, created_at);

CREATE INDEX gift_card_sales_store_id_serial_number_normalized_idx ON gift_card_sales (store_id, serial_number_normalized);

CREATE INDEX idempotency_requests_expires_at_idx ON idempotency_requests (expires_at);

CREATE UNIQUE INDEX idempotency_requests_store_id_user_id_key_route_key ON idempotency_requests (store_id, user_id, key, route);

CREATE INDEX lost_customers_store_id_business_date_deleted_at_occurred_time_ ON lost_customers (store_id, business_date, deleted_at, occurred_time);

CREATE UNIQUE INDEX payment_breakdowns_work_record_id_key ON payment_breakdowns (work_record_id);

CREATE INDEX payroll_settlements_store_id_membership_id_settlement_date_idx ON payroll_settlements (store_id, membership_id, settlement_date);

CREATE UNIQUE INDEX service_item_price_options_service_item_id_duration_minu_key ON service_item_price_options (service_item_id, duration_minutes, price_cents);

CREATE INDEX service_item_price_options_service_item_id_position_idx ON service_item_price_options (service_item_id, "position");

CREATE INDEX service_items_store_id_is_enabled_position_idx ON service_items (store_id, is_enabled, "position");

CREATE INDEX shifts_membership_id_clock_out_at_idx ON shifts (membership_id, clock_out_at);

CREATE UNIQUE INDEX shifts_one_open_shift_per_member ON shifts (store_id, membership_id) WHERE (clock_out_at IS NULL);

CREATE INDEX shifts_store_id_business_date_idx ON shifts (store_id, business_date);

CREATE INDEX store_data_import_previews_expires_at_idx ON store_data_import_previews (expires_at);

CREATE UNIQUE INDEX store_data_import_previews_store_id_user_id_idempotency_key_key ON store_data_import_previews (store_id, user_id, idempotency_key);

CREATE UNIQUE INDEX store_join_requests_one_pending_per_user ON store_join_requests (store_id, user_id) WHERE (status = 'PENDING');

CREATE INDEX store_join_requests_store_id_status_idx ON store_join_requests (store_id, status);

CREATE INDEX store_join_requests_user_id_status_idx ON store_join_requests (user_id, status);

CREATE UNIQUE INDEX store_memberships_active_display_name ON store_memberships (store_id, display_name_normalized) WHERE ((status = 'ACTIVE') AND (deleted_at IS NULL));

CREATE UNIQUE INDEX store_memberships_one_active_owner ON store_memberships (store_id) WHERE ((role = 'OWNER') AND (status = 'ACTIVE') AND (deleted_at IS NULL));

CREATE INDEX store_memberships_store_id_display_name_normalized_idx ON store_memberships (store_id, display_name_normalized);

CREATE INDEX store_memberships_store_id_status_idx ON store_memberships (store_id, status);

CREATE UNIQUE INDEX store_memberships_store_id_user_id_key ON store_memberships (store_id, user_id);

CREATE UNIQUE INDEX stores_owner_membership_id_key ON stores (owner_membership_id);

CREATE INDEX stores_status_idx ON stores (status);

CREATE UNIQUE INDEX stores_store_code_key ON stores (store_code);

CREATE UNIQUE INDEX users_firebase_uid_key ON users (firebase_uid);

CREATE UNIQUE INDEX users_phone_e164_key ON users (phone_e164);

CREATE UNIQUE INDEX work_bot_aliases_store_id_alias_normalized_key ON work_bot_aliases (store_id, alias_normalized);

CREATE INDEX work_bot_aliases_store_id_is_enabled_idx ON work_bot_aliases (store_id, is_enabled);

CREATE UNIQUE INDEX work_bot_group_bindings_platform_bot_id_group_id_key ON work_bot_group_bindings (platform, bot_id, group_id);

CREATE INDEX work_bot_group_bindings_store_id_updated_at_idx ON work_bot_group_bindings (store_id, updated_at);

CREATE UNIQUE INDEX work_bot_member_bindings_active_work_record_id_key ON work_bot_member_bindings (active_work_record_id);

CREATE UNIQUE INDEX work_bot_member_bindings_group_binding_id_membership_id_key ON work_bot_member_bindings (group_binding_id, membership_id);

CREATE UNIQUE INDEX work_bot_member_bindings_group_binding_id_sender_id_key ON work_bot_member_bindings (group_binding_id, sender_id);

CREATE INDEX work_bot_member_bindings_membership_id_idx ON work_bot_member_bindings (membership_id);

CREATE UNIQUE INDEX work_bot_member_bindings_one_active_per_membership_key ON work_bot_member_bindings (membership_id) WHERE (active_work_record_id IS NOT NULL);

CREATE INDEX work_bot_operations_group_binding_id_sender_id_created_at_idx ON work_bot_operations (group_binding_id, sender_id, created_at);

CREATE UNIQUE INDEX work_bot_operations_platform_bot_id_group_id_message_id_key ON work_bot_operations (platform, bot_id, group_id, message_id);

CREATE INDEX work_bot_operations_store_id_created_at_idx ON work_bot_operations (store_id, created_at);

CREATE INDEX work_record_addon_snapshots_work_record_id_position_idx ON work_record_addon_snapshots (work_record_id, "position");

CREATE INDEX work_record_discount_snapshots_work_record_id_position_idx ON work_record_discount_snapshots (work_record_id, "position");

CREATE UNIQUE INDEX work_record_service_snapshots_work_record_id_key ON work_record_service_snapshots (work_record_id);

CREATE INDEX work_records_handoff_paid_idx ON work_records (store_id, handoff_paid_business_date);

CREATE INDEX work_records_handoff_recipient_idx ON work_records (store_id, handoff_recipient_membership_id, business_date);

CREATE INDEX work_records_store_id_business_date_start_at_idx ON work_records (store_id, business_date, start_at);

CREATE INDEX work_records_store_id_employee_membership_id_business_date_idx ON work_records (store_id, employee_membership_id, business_date);

CREATE INDEX work_records_store_id_is_highlighted_business_date_idx ON work_records (store_id, is_highlighted, business_date);

CREATE INDEX work_records_store_id_status_idx ON work_records (store_id, status);
