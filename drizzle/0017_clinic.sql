CREATE SCHEMA "clinic";
--> statement-breakpoint
CREATE TYPE "clinic"."balance_kind" AS ENUM('pay_later', 'redeemed', 'credit_sold', 'refund', 'manual', 'void');--> statement-breakpoint
CREATE TYPE "clinic"."confirmation" AS ENUM('none', 'whatsapp', 'phone', 'email', 'in_person');--> statement-breakpoint
CREATE TYPE "clinic"."contact_channel" AS ENUM('whatsapp', 'email', 'none');--> statement-breakpoint
CREATE TYPE "clinic"."deposit_mode" AS ENUM('none', 'percent', 'fixed');--> statement-breakpoint
CREATE TYPE "clinic"."form_requirement" AS ENUM('none', 'every', 'first', 'expires');--> statement-breakpoint
CREATE TYPE "clinic"."line_kind" AS ENUM('service', 'product', 'package', 'gift_card', 'credit');--> statement-breakpoint
CREATE TYPE "clinic"."payment_kind" AS ENUM('payment', 'deposit', 'refund');--> statement-breakpoint
CREATE TYPE "clinic"."photo_kind" AS ENUM('before', 'after', 'other');--> statement-breakpoint
CREATE TYPE "clinic"."resource_kind" AS ENUM('room', 'bed', 'chair', 'machine');--> statement-breakpoint
CREATE TYPE "clinic"."rule_level" AS ENUM('off', 'warn', 'block');--> statement-breakpoint
CREATE TYPE "clinic"."tender" AS ENUM('tunai', 'qris', 'transfer', 'kartu_debit', 'kartu_kredit', 'gopay', 'ovo', 'dana', 'shopeepay', 'lainnya', 'gift_card', 'client_credit', 'pay_later');--> statement-breakpoint
CREATE TYPE "clinic"."ticket_source" AS ENUM('staff', 'online');--> statement-breakpoint
CREATE TYPE "clinic"."ticket_status" AS ENUM('requested', 'scheduled', 'checked_in', 'closed', 'cancelled', 'no_show', 'rejected', 'voided');--> statement-breakpoint
CREATE TYPE "clinic"."tip_kind" AS ENUM('direct', 'withheld');--> statement-breakpoint
CREATE TYPE "clinic"."waitlist_status" AS ENUM('waiting', 'booked', 'removed');--> statement-breakpoint
ALTER TYPE "public"."movement_type" ADD VALUE 'treatment';--> statement-breakpoint
ALTER TYPE "public"."movement_type" ADD VALUE 'treatment_void';--> statement-breakpoint
CREATE TABLE "clinic"."balance_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"delta" bigint NOT NULL,
	"kind" "clinic"."balance_kind" NOT NULL,
	"ticket_id" uuid,
	"comment" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_balance_entries_not_zero" CHECK ("clinic"."balance_entries"."delta" <> 0),
	CONSTRAINT "clinic_balance_entries_manual_explained" CHECK ("clinic"."balance_entries"."kind" <> 'manual' or length(trim(coalesce("clinic"."balance_entries"."comment", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."client_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"body" text NOT NULL,
	"popup" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "clinic_client_notes_removal" CHECK (("clinic"."client_notes"."removed_at" is null) = ("clinic"."client_notes"."removed_by" is null))
);
--> statement-breakpoint
CREATE TABLE "clinic"."client_package_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_package_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"service_name" text NOT NULL,
	"qty" integer NOT NULL,
	CONSTRAINT "clinic_client_package_items_qty" CHECK ("clinic"."client_package_items"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."client_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"package_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "clinic"."client_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"ticket_id" uuid,
	"kind" "clinic"."photo_kind" DEFAULT 'other' NOT NULL,
	"caption" text,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "clinic_client_photos_mime" CHECK ("clinic"."client_photos"."mime" in ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "clinic_client_photos_size" CHECK (octet_length("clinic"."client_photos"."bytes") between 1 and 4194304),
	CONSTRAINT "clinic_client_photos_removal" CHECK (("clinic"."client_photos"."removed_at" is null) = ("clinic"."client_photos"."removed_by" is null))
);
--> statement-breakpoint
CREATE TABLE "clinic"."clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_number" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"phone" text,
	"email" text,
	"address" text,
	"city" text,
	"birthday" date,
	"category" text,
	"heard_from" text,
	"referred_by" uuid,
	"remind_by" "clinic"."contact_channel" DEFAULT 'whatsapp' NOT NULL,
	"promo_opt_in" boolean DEFAULT false NOT NULL,
	"merged_into" uuid,
	"archived_at" timestamp with time zone,
	"created_by" uuid,
	"source" "clinic"."ticket_source" DEFAULT 'staff' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_clients_staff_named" CHECK ("clinic"."clients"."source" = 'online' or "clinic"."clients"."created_by" is not null),
	CONSTRAINT "clinic_clients_not_self" CHECK ("clinic"."clients"."merged_into" is null or "clinic"."clients"."merged_into" <> "clinic"."clients"."id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."employees" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"title" text,
	"bio" text,
	"online_bookable" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic"."settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"day_start" smallint DEFAULT 480 NOT NULL,
	"day_end" smallint DEFAULT 1200 NOT NULL,
	"slot_minutes" smallint DEFAULT 15 NOT NULL,
	"rule_overlap" "clinic"."rule_level" DEFAULT 'warn' NOT NULL,
	"rule_not_working" "clinic"."rule_level" DEFAULT 'warn' NOT NULL,
	"rule_past" "clinic"."rule_level" DEFAULT 'warn' NOT NULL,
	"rule_odd_hours" "clinic"."rule_level" DEFAULT 'warn' NOT NULL,
	"rule_limitation" "clinic"."rule_level" DEFAULT 'block' NOT NULL,
	"rule_resource" "clinic"."rule_level" DEFAULT 'warn' NOT NULL,
	"appointment_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"online_enabled" boolean DEFAULT false NOT NULL,
	"online_approval" boolean DEFAULT true NOT NULL,
	"online_show_prices" boolean DEFAULT true NOT NULL,
	"online_min_notice_hours" integer DEFAULT 24 NOT NULL,
	"online_max_days" integer DEFAULT 60 NOT NULL,
	"online_interval_minutes" smallint DEFAULT 30 NOT NULL,
	"online_policy" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_settings_singleton" CHECK ("clinic"."settings"."id" = 1),
	CONSTRAINT "clinic_settings_hours" CHECK ("clinic"."settings"."day_start" between 0 and 1439 and "clinic"."settings"."day_end" between 1 and 1440 and "clinic"."settings"."day_end" > "clinic"."settings"."day_start"),
	CONSTRAINT "clinic_settings_steps" CHECK ("clinic"."settings"."slot_minutes" in (5, 10, 15, 20, 30, 60) and "clinic"."settings"."online_interval_minutes" between 5 and 240),
	CONSTRAINT "clinic_settings_window" CHECK ("clinic"."settings"."online_min_notice_hours" between 0 and 720 and "clinic"."settings"."online_max_days" between 1 and 365)
);
--> statement-breakpoint
CREATE TABLE "clinic"."shift_days" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"start_minute" smallint,
	"end_minute" smallint,
	"reason" text,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shift_days_user_id_day_pk" PRIMARY KEY("user_id","day"),
	CONSTRAINT "clinic_shift_days_whole" CHECK (("clinic"."shift_days"."start_minute" is null) = ("clinic"."shift_days"."end_minute" is null) and ("clinic"."shift_days"."start_minute" is null or "clinic"."shift_days"."end_minute" > "clinic"."shift_days"."start_minute"))
);
--> statement-breakpoint
CREATE TABLE "clinic"."shifts" (
	"user_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"start_minute" smallint NOT NULL,
	"end_minute" smallint NOT NULL,
	CONSTRAINT "shifts_user_id_weekday_pk" PRIMARY KEY("user_id","weekday"),
	CONSTRAINT "clinic_shifts_sane" CHECK ("clinic"."shifts"."weekday" between 1 and 7 and "clinic"."shifts"."start_minute" between 0 and 1439 and "clinic"."shifts"."end_minute" between 1 and 1440 and "clinic"."shifts"."end_minute" > "clinic"."shifts"."start_minute")
);
--> statement-breakpoint
CREATE TABLE "clinic"."form_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"ticket_id" uuid,
	"form_name" text NOT NULL,
	"fields" jsonb NOT NULL,
	"answers" jsonb NOT NULL,
	"taken_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic"."form_services" (
	"form_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	CONSTRAINT "form_services_form_id_service_id_pk" PRIMARY KEY("form_id","service_id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"subheading" text,
	"color" text DEFAULT '#3a6ae8' NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"requirement" "clinic"."form_requirement" DEFAULT 'none' NOT NULL,
	"expires_months" smallint,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_forms_color" CHECK ("clinic"."forms"."color" ~ '^#[0-9a-fA-F]{6}$'),
	CONSTRAINT "clinic_forms_expiry" CHECK (("clinic"."forms"."requirement" = 'expires') = ("clinic"."forms"."expires_months" is not null) and ("clinic"."forms"."expires_months" is null or "clinic"."forms"."expires_months" between 1 and 60))
);
--> statement-breakpoint
CREATE TABLE "clinic"."gift_card_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gift_card_id" uuid NOT NULL,
	"delta" bigint NOT NULL,
	"ticket_id" uuid,
	"comment" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_gift_card_entries_not_zero" CHECK ("clinic"."gift_card_entries"."delta" <> 0),
	CONSTRAINT "clinic_gift_card_entries_explained" CHECK ("clinic"."gift_card_entries"."ticket_id" is not null or length(trim(coalesce("clinic"."gift_card_entries"."comment", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."gift_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"expires_on" date,
	"comment" text,
	"ticket_id" uuid,
	"disabled_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_gift_cards_code" CHECK ("clinic"."gift_cards"."code" ~ '^[A-Za-z0-9]{4,20}$')
);
--> statement-breakpoint
CREATE TABLE "clinic"."package_items" (
	"package_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	CONSTRAINT "package_items_package_id_service_id_pk" PRIMARY KEY("package_id","service_id"),
	CONSTRAINT "clinic_package_items_qty" CHECK ("clinic"."package_items"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."package_uses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_package_uses_not_zero" CHECK ("clinic"."package_uses"."qty" <> 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"price" bigint NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_packages_price" CHECK ("clinic"."packages"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" "clinic"."resource_kind" DEFAULT 'room' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "clinic"."service_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT '#3a8fb7' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "clinic_service_categories_color" CHECK ("clinic"."service_categories"."color" ~ '^#[0-9a-fA-F]{6}$')
);
--> statement-breakpoint
CREATE TABLE "clinic"."service_consumables" (
	"service_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"qty" bigint NOT NULL,
	CONSTRAINT "service_consumables_service_id_item_id_pk" PRIMARY KEY("service_id","item_id"),
	CONSTRAINT "clinic_service_consumables_qty" CHECK ("clinic"."service_consumables"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."service_employees" (
	"service_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "service_employees_service_id_user_id_pk" PRIMARY KEY("service_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."service_resources" (
	"service_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	CONSTRAINT "service_resources_service_id_resource_id_pk" PRIMARY KEY("service_id","resource_id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"client_description" text,
	"category_id" uuid NOT NULL,
	"price" bigint NOT NULL,
	"duration_minutes" smallint NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"deposit_mode" "clinic"."deposit_mode" DEFAULT 'none' NOT NULL,
	"deposit_value" bigint DEFAULT 0 NOT NULL,
	"online_bookable" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_services_sane" CHECK ("clinic"."services"."price" >= 0 and "clinic"."services"."duration_minutes" between 5 and 720),
	CONSTRAINT "clinic_services_deposit" CHECK ("clinic"."services"."deposit_value" >= 0 and ("clinic"."services"."deposit_mode" <> 'percent' or "clinic"."services"."deposit_value" <= 10000) and ("clinic"."services"."deposit_mode" <> 'none' or "clinic"."services"."deposit_value" = 0))
);
--> statement-breakpoint
CREATE TABLE "clinic"."ticket_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"kind" "clinic"."line_kind" NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"service_id" uuid,
	"package_id" uuid,
	"item_id" uuid,
	"employee_id" uuid,
	"resource_id" uuid,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"qty" bigint DEFAULT 1 NOT NULL,
	"unit_price" bigint NOT NULL,
	"discount" bigint DEFAULT 0 NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"redeems_item_id" uuid,
	"gift_card_code" text,
	"gift_card_expires_on" date,
	CONSTRAINT "clinic_ticket_lines_kind" CHECK (("clinic"."ticket_lines"."kind" = 'service') = ("clinic"."ticket_lines"."service_id" is not null)
        and ("clinic"."ticket_lines"."kind" = 'package') = ("clinic"."ticket_lines"."package_id" is not null)
        and ("clinic"."ticket_lines"."kind" = 'product') = ("clinic"."ticket_lines"."item_id" is not null)
        and ("clinic"."ticket_lines"."kind" = 'gift_card') = ("clinic"."ticket_lines"."gift_card_code" is not null)),
	CONSTRAINT "clinic_ticket_lines_money" CHECK ("clinic"."ticket_lines"."qty" > 0 and "clinic"."ticket_lines"."unit_price" >= 0 and "clinic"."ticket_lines"."discount" >= 0 and "clinic"."ticket_lines"."discount" <= "clinic"."ticket_lines"."qty" * "clinic"."ticket_lines"."unit_price"),
	CONSTRAINT "clinic_ticket_lines_redeemed_free" CHECK ("clinic"."ticket_lines"."redeems_item_id" is null or ("clinic"."ticket_lines"."kind" = 'service' and "clinic"."ticket_lines"."unit_price" = 0)),
	CONSTRAINT "clinic_ticket_lines_span" CHECK (("clinic"."ticket_lines"."starts_at" is null) = ("clinic"."ticket_lines"."ends_at" is null) and ("clinic"."ticket_lines"."starts_at" is null or "clinic"."ticket_lines"."ends_at" > "clinic"."ticket_lines"."starts_at"))
);
--> statement-breakpoint
CREATE TABLE "clinic"."ticket_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	"action" text NOT NULL,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "clinic"."ticket_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"kind" "clinic"."payment_kind" DEFAULT 'payment' NOT NULL,
	"tender" "clinic"."tender" NOT NULL,
	"amount" bigint NOT NULL,
	"gift_card_id" uuid,
	"comment" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_ticket_payments_sign" CHECK (("clinic"."ticket_payments"."kind" = 'refund' and "clinic"."ticket_payments"."amount" < 0) or ("clinic"."ticket_payments"."kind" <> 'refund' and "clinic"."ticket_payments"."amount" > 0)),
	CONSTRAINT "clinic_ticket_payments_gift_card" CHECK (("clinic"."ticket_payments"."tender" = 'gift_card') = ("clinic"."ticket_payments"."gift_card_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "clinic"."ticket_tips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" "clinic"."tip_kind" DEFAULT 'withheld' NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "clinic_ticket_tips_amount" CHECK ("clinic"."ticket_tips"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_number" text NOT NULL,
	"status" "clinic"."ticket_status" DEFAULT 'scheduled' NOT NULL,
	"source" "clinic"."ticket_source" DEFAULT 'staff' NOT NULL,
	"client_id" uuid,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"block_before" smallint DEFAULT 0 NOT NULL,
	"block_after" smallint DEFAULT 0 NOT NULL,
	"appointment_type" text,
	"confirmation" "clinic"."confirmation" DEFAULT 'none' NOT NULL,
	"notes" text,
	"series_id" uuid,
	"deposit_required" bigint DEFAULT 0 NOT NULL,
	"checked_in_at" timestamp with time zone,
	"services_total" bigint,
	"products_total" bigint,
	"discount" bigint,
	"tax_amount" bigint,
	"services_tax" bigint,
	"tax_mode" "tax_mode",
	"tax_rate_bps" integer,
	"total" bigint,
	"sale_id" uuid,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"end_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_tickets_staff_named" CHECK ("clinic"."tickets"."source" = 'online' or "clinic"."tickets"."created_by" is not null),
	CONSTRAINT "clinic_tickets_span" CHECK (("clinic"."tickets"."starts_at" is null) = ("clinic"."tickets"."ends_at" is null) and ("clinic"."tickets"."starts_at" is null or "clinic"."tickets"."ends_at" > "clinic"."tickets"."starts_at")),
	CONSTRAINT "clinic_tickets_blocks" CHECK ("clinic"."tickets"."block_before" between 0 and 60 and "clinic"."tickets"."block_after" between 0 and 60),
	CONSTRAINT "clinic_tickets_notes_short" CHECK (length("clinic"."tickets"."notes") <= 300),
	CONSTRAINT "clinic_tickets_closed_whole" CHECK (("clinic"."tickets"."status" not in ('closed', 'voided')) or ("clinic"."tickets"."closed_at" is not null and "clinic"."tickets"."closed_by" is not null and "clinic"."tickets"."total" is not null)),
	CONSTRAINT "clinic_tickets_end_explained" CHECK ("clinic"."tickets"."status" not in ('cancelled', 'no_show', 'rejected', 'voided') or "clinic"."tickets"."ended_at" is not null),
	CONSTRAINT "clinic_tickets_void_explained" CHECK ("clinic"."tickets"."status" <> 'voided' or ("clinic"."tickets"."ended_by" is not null and "clinic"."tickets"."end_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "clinic"."time_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid,
	"resource_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"description" text,
	"series_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "clinic_time_blocks_one_owner" CHECK (("clinic"."time_blocks"."employee_id" is null) <> ("clinic"."time_blocks"."resource_id" is null)),
	CONSTRAINT "clinic_time_blocks_span" CHECK ("clinic"."time_blocks"."ends_at" > "clinic"."time_blocks"."starts_at"),
	CONSTRAINT "clinic_time_blocks_removal" CHECK (("clinic"."time_blocks"."removed_at" is null) = ("clinic"."time_blocks"."removed_by" is null))
);
--> statement-breakpoint
CREATE TABLE "clinic"."treatment_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"ticket_id" uuid,
	"amends_id" uuid,
	"complaint" text,
	"findings" text,
	"diagnosis" text,
	"diagnosis_code" text,
	"treatment" text NOT NULL,
	"plan" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_treatment_records_text" CHECK (length(trim("clinic"."treatment_records"."treatment")) > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."waitlist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"employee_id" uuid,
	"service_id" uuid,
	"preferred_day" date,
	"from_minute" smallint,
	"to_minute" smallint,
	"comment" text,
	"status" "clinic"."waitlist_status" DEFAULT 'waiting' NOT NULL,
	"ticket_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "clinic_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."balance_entries" ADD CONSTRAINT "balance_entries_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."balance_entries" ADD CONSTRAINT "balance_entries_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."balance_entries" ADD CONSTRAINT "balance_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_notes" ADD CONSTRAINT "client_notes_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_notes" ADD CONSTRAINT "client_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_notes" ADD CONSTRAINT "client_notes_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_package_items" ADD CONSTRAINT "client_package_items_client_package_id_client_packages_id_fk" FOREIGN KEY ("client_package_id") REFERENCES "clinic"."client_packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_package_items" ADD CONSTRAINT "client_package_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_packages" ADD CONSTRAINT "client_packages_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_packages" ADD CONSTRAINT "client_packages_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "clinic"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_packages" ADD CONSTRAINT "client_packages_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_photos" ADD CONSTRAINT "client_photos_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_photos" ADD CONSTRAINT "client_photos_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_photos" ADD CONSTRAINT "client_photos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_photos" ADD CONSTRAINT "client_photos_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD CONSTRAINT "clients_referred_by_clients_id_fk" FOREIGN KEY ("referred_by") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD CONSTRAINT "clients_merged_into_clients_id_fk" FOREIGN KEY ("merged_into") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD CONSTRAINT "clients_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD CONSTRAINT "employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD CONSTRAINT "employees_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."settings" ADD CONSTRAINT "settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."shift_days" ADD CONSTRAINT "shift_days_user_id_employees_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."shift_days" ADD CONSTRAINT "shift_days_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."shifts" ADD CONSTRAINT "shifts_user_id_employees_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."form_responses" ADD CONSTRAINT "form_responses_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "clinic"."forms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."form_responses" ADD CONSTRAINT "form_responses_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."form_responses" ADD CONSTRAINT "form_responses_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."form_responses" ADD CONSTRAINT "form_responses_taken_by_users_id_fk" FOREIGN KEY ("taken_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."form_services" ADD CONSTRAINT "form_services_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "clinic"."forms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."form_services" ADD CONSTRAINT "form_services_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."forms" ADD CONSTRAINT "forms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_card_entries" ADD CONSTRAINT "gift_card_entries_gift_card_id_gift_cards_id_fk" FOREIGN KEY ("gift_card_id") REFERENCES "clinic"."gift_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_card_entries" ADD CONSTRAINT "gift_card_entries_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_card_entries" ADD CONSTRAINT "gift_card_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_cards" ADD CONSTRAINT "gift_cards_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_cards" ADD CONSTRAINT "gift_cards_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."package_items" ADD CONSTRAINT "package_items_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "clinic"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."package_items" ADD CONSTRAINT "package_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."package_uses" ADD CONSTRAINT "package_uses_item_id_client_package_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "clinic"."client_package_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."package_uses" ADD CONSTRAINT "package_uses_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."package_uses" ADD CONSTRAINT "package_uses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD CONSTRAINT "packages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_consumables" ADD CONSTRAINT "service_consumables_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_consumables" ADD CONSTRAINT "service_consumables_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_employees" ADD CONSTRAINT "service_employees_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_employees" ADD CONSTRAINT "service_employees_user_id_employees_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_resources" ADD CONSTRAINT "service_resources_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_resources" ADD CONSTRAINT "service_resources_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "clinic"."resources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD CONSTRAINT "services_category_id_service_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "clinic"."service_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD CONSTRAINT "services_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "clinic"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_employee_id_employees_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "clinic"."resources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_redeems_item_id_client_package_items_id_fk" FOREIGN KEY ("redeems_item_id") REFERENCES "clinic"."client_package_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_log" ADD CONSTRAINT "ticket_log_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_log" ADD CONSTRAINT "ticket_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_payments" ADD CONSTRAINT "ticket_payments_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_payments" ADD CONSTRAINT "ticket_payments_gift_card_id_gift_cards_id_fk" FOREIGN KEY ("gift_card_id") REFERENCES "clinic"."gift_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_payments" ADD CONSTRAINT "ticket_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD CONSTRAINT "ticket_tips_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD CONSTRAINT "ticket_tips_employee_id_employees_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "tickets_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "tickets_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "tickets_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "tickets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_blocks" ADD CONSTRAINT "time_blocks_employee_id_employees_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_blocks" ADD CONSTRAINT "time_blocks_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "clinic"."resources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_blocks" ADD CONSTRAINT "time_blocks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_blocks" ADD CONSTRAINT "time_blocks_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."treatment_records" ADD CONSTRAINT "treatment_records_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."treatment_records" ADD CONSTRAINT "treatment_records_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."treatment_records" ADD CONSTRAINT "treatment_records_amends_id_treatment_records_id_fk" FOREIGN KEY ("amends_id") REFERENCES "clinic"."treatment_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."treatment_records" ADD CONSTRAINT "treatment_records_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD CONSTRAINT "waitlist_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD CONSTRAINT "waitlist_employee_id_employees_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD CONSTRAINT "waitlist_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD CONSTRAINT "waitlist_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD CONSTRAINT "waitlist_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD CONSTRAINT "waitlist_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clinic_balance_entries_client_idx" ON "clinic"."balance_entries" USING btree ("client_id","created_at");--> statement-breakpoint
CREATE INDEX "clinic_client_notes_client_idx" ON "clinic"."client_notes" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "clinic_client_package_items_package_idx" ON "clinic"."client_package_items" USING btree ("client_package_id");--> statement-breakpoint
CREATE INDEX "clinic_client_packages_client_idx" ON "clinic"."client_packages" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "clinic_client_photos_client_idx" ON "clinic"."client_photos" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_clients_number_idx" ON "clinic"."clients" USING btree ("client_number");--> statement-breakpoint
CREATE INDEX "clinic_clients_name_idx" ON "clinic"."clients" USING btree (lower("first_name"),lower("last_name"));--> statement-breakpoint
CREATE INDEX "clinic_clients_phone_idx" ON "clinic"."clients" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "clinic_form_responses_client_idx" ON "clinic"."form_responses" USING btree ("client_id","form_id");--> statement-breakpoint
CREATE INDEX "clinic_form_responses_ticket_idx" ON "clinic"."form_responses" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "clinic_gift_card_entries_card_idx" ON "clinic"."gift_card_entries" USING btree ("gift_card_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_gift_cards_code_idx" ON "clinic"."gift_cards" USING btree (upper("code"));--> statement-breakpoint
CREATE INDEX "clinic_package_uses_item_idx" ON "clinic"."package_uses" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_service_categories_name_idx" ON "clinic"."service_categories" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_services_code_idx" ON "clinic"."services" USING btree (lower("code"));--> statement-breakpoint
CREATE INDEX "clinic_services_category_idx" ON "clinic"."services" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "clinic_ticket_lines_ticket_idx" ON "clinic"."ticket_lines" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "clinic_ticket_lines_employee_idx" ON "clinic"."ticket_lines" USING btree ("employee_id","starts_at");--> statement-breakpoint
CREATE INDEX "clinic_ticket_lines_resource_idx" ON "clinic"."ticket_lines" USING btree ("resource_id","starts_at");--> statement-breakpoint
CREATE INDEX "clinic_ticket_log_ticket_idx" ON "clinic"."ticket_log" USING btree ("ticket_id","at");--> statement-breakpoint
CREATE INDEX "clinic_ticket_log_at_idx" ON "clinic"."ticket_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "clinic_ticket_payments_ticket_idx" ON "clinic"."ticket_payments" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "clinic_ticket_payments_created_idx" ON "clinic"."ticket_payments" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "clinic_ticket_tips_ticket_idx" ON "clinic"."ticket_tips" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_tickets_number_idx" ON "clinic"."tickets" USING btree ("ticket_number");--> statement-breakpoint
CREATE INDEX "clinic_tickets_starts_idx" ON "clinic"."tickets" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "clinic_tickets_client_idx" ON "clinic"."tickets" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "clinic_tickets_closed_idx" ON "clinic"."tickets" USING btree ("closed_at");--> statement-breakpoint
CREATE INDEX "clinic_tickets_requested_idx" ON "clinic"."tickets" USING btree ("created_at") WHERE "clinic"."tickets"."status" = 'requested';--> statement-breakpoint
CREATE INDEX "clinic_time_blocks_starts_idx" ON "clinic"."time_blocks" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "clinic_treatment_records_client_idx" ON "clinic"."treatment_records" USING btree ("client_id","recorded_at");--> statement-breakpoint
CREATE INDEX "clinic_waitlist_waiting_idx" ON "clinic"."waitlist" USING btree ("created_at") WHERE "clinic"."waitlist"."status" = 'waiting';