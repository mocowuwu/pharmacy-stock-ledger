ALTER TYPE "clinic"."balance_kind" ADD VALUE 'referral';--> statement-breakpoint
ALTER TYPE "clinic"."confirmation" ADD VALUE 'online';--> statement-breakpoint
ALTER TYPE "clinic"."line_kind" ADD VALUE 'membership';--> statement-breakpoint
ALTER TYPE "clinic"."payment_kind" ADD VALUE 'correction';--> statement-breakpoint
ALTER TYPE "clinic"."ticket_source" ADD VALUE 'kiosk';--> statement-breakpoint
CREATE TABLE "clinic"."branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"phone" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "clinic"."taxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"rate_bps" integer NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "clinic_taxes_rate" CHECK ("clinic"."taxes"."rate_bps" between 1 and 10000)
);
--> statement-breakpoint
CREATE TABLE "clinic"."closed_days" (
	"day" date PRIMARY KEY NOT NULL,
	"reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic"."form_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"response_id" uuid NOT NULL,
	"field_id" text NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	CONSTRAINT "clinic_form_files_mime" CHECK ("clinic"."form_files"."mime" in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
	CONSTRAINT "clinic_form_files_size" CHECK (octet_length("clinic"."form_files"."bytes") between 1 and 6291456)
);
--> statement-breakpoint
CREATE TABLE "clinic"."package_products" (
	"package_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	CONSTRAINT "package_products_package_id_item_id_pk" PRIMARY KEY("package_id","item_id"),
	CONSTRAINT "clinic_package_products_qty" CHECK ("clinic"."package_products"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."service_staff_terms" (
	"service_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"price" bigint,
	"duration_minutes" smallint,
	"backbar" bigint,
	CONSTRAINT "service_staff_terms_service_id_user_id_pk" PRIMARY KEY("service_id","user_id"),
	CONSTRAINT "clinic_service_staff_terms_sane" CHECK (("clinic"."service_staff_terms"."price" is not null or "clinic"."service_staff_terms"."duration_minutes" is not null or "clinic"."service_staff_terms"."backbar" is not null) and coalesce("clinic"."service_staff_terms"."backbar", 0) >= 0 and ("clinic"."service_staff_terms"."price" is null or "clinic"."service_staff_terms"."price" >= 0) and ("clinic"."service_staff_terms"."duration_minutes" is null or "clinic"."service_staff_terms"."duration_minutes" between 5 and 720))
);
--> statement-breakpoint
CREATE TABLE "clinic"."service_taxes" (
	"service_id" uuid NOT NULL,
	"tax_id" uuid NOT NULL,
	CONSTRAINT "service_taxes_service_id_tax_id_pk" PRIMARY KEY("service_id","tax_id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."drawer_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"from_at" timestamp with time zone NOT NULL,
	"to_at" timestamp with time zone NOT NULL,
	"starting" bigint NOT NULL,
	"expected" bigint NOT NULL,
	"counted" bigint NOT NULL,
	"pieces" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"non_cash" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"comment" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	CONSTRAINT "clinic_drawer_counts_sane" CHECK ("clinic"."drawer_counts"."to_at" > "clinic"."drawer_counts"."from_at" and "clinic"."drawer_counts"."counted" >= 0 and "clinic"."drawer_counts"."starting" >= 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."drawer_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"category" text,
	"comment" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	CONSTRAINT "clinic_drawer_entries_kind" CHECK ("clinic"."drawer_entries"."kind" in ('petty', 'drop') and "clinic"."drawer_entries"."amount" <> 0 and ("clinic"."drawer_entries"."kind" <> 'drop' or "clinic"."drawer_entries"."amount" < 0))
);
--> statement-breakpoint
CREATE TABLE "clinic"."expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"category" text NOT NULL,
	"vendor" text,
	"description" text,
	"amount" bigint NOT NULL,
	"paid_by" text,
	"drawer_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	CONSTRAINT "clinic_expenses_amount" CHECK ("clinic"."expenses"."amount" > 0),
	CONSTRAINT "clinic_expenses_void" CHECK (("clinic"."expenses"."voided_at" is null) = ("clinic"."expenses"."voided_by" is null) and ("clinic"."expenses"."voided_at" is null or length(trim(coalesce("clinic"."expenses"."void_reason", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "clinic"."loyalty_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"kind" text NOT NULL,
	"ticket_id" uuid,
	"referred_id" uuid,
	"comment" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_loyalty_entries_not_zero" CHECK ("clinic"."loyalty_entries"."delta" <> 0),
	CONSTRAINT "clinic_loyalty_entries_kind" CHECK ("clinic"."loyalty_entries"."kind" in ('earned', 'redeemed', 'referral', 'manual', 'void')),
	CONSTRAINT "clinic_loyalty_entries_explained" CHECK ("clinic"."loyalty_entries"."kind" <> 'manual' or length(trim(coalesce("clinic"."loyalty_entries"."comment", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."loyalty_rewards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"points" integer NOT NULL,
	"amount" bigint,
	"service_id" uuid,
	"item_id" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "clinic_loyalty_rewards_points" CHECK ("clinic"."loyalty_rewards"."points" > 0),
	CONSTRAINT "clinic_loyalty_rewards_kind" CHECK (("clinic"."loyalty_rewards"."kind" = 'discount' and "clinic"."loyalty_rewards"."amount" > 0 and "clinic"."loyalty_rewards"."service_id" is null and "clinic"."loyalty_rewards"."item_id" is null)
        or ("clinic"."loyalty_rewards"."kind" = 'service' and "clinic"."loyalty_rewards"."service_id" is not null and "clinic"."loyalty_rewards"."amount" is null and "clinic"."loyalty_rewards"."item_id" is null)
        or ("clinic"."loyalty_rewards"."kind" = 'product' and "clinic"."loyalty_rewards"."item_id" is not null and "clinic"."loyalty_rewards"."amount" is null and "clinic"."loyalty_rewards"."service_id" is null))
);
--> statement-breakpoint
CREATE TABLE "clinic"."membership_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"membership_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"ticket_id" uuid NOT NULL,
	"services" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"voided_at" timestamp with time zone,
	CONSTRAINT "clinic_membership_periods_span" CHECK ("clinic"."membership_periods"."ends_on" >= "clinic"."membership_periods"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "clinic"."membership_plan_services" (
	"plan_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"commission" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "membership_plan_services_plan_id_service_id_pk" PRIMARY KEY("plan_id","service_id"),
	CONSTRAINT "clinic_membership_plan_services_sane" CHECK ("clinic"."membership_plan_services"."qty" >= 0 and "clinic"."membership_plan_services"."commission" >= 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."membership_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"price" bigint NOT NULL,
	"every_months" smallint DEFAULT 1 NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"service_discount_bps" integer DEFAULT 0 NOT NULL,
	"product_discount_bps" integer DEFAULT 0 NOT NULL,
	"comment" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_membership_plans_sane" CHECK ("clinic"."membership_plans"."price" >= 0 and "clinic"."membership_plans"."every_months" between 1 and 60 and "clinic"."membership_plans"."service_discount_bps" between 0 and 10000 and "clinic"."membership_plans"."product_discount_bps" between 0 and 10000)
);
--> statement-breakpoint
CREATE TABLE "clinic"."membership_uses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_membership_uses_not_zero" CHECK ("clinic"."membership_uses"."qty" <> 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price" bigint NOT NULL,
	"every_months" smallint NOT NULL,
	"service_discount_bps" integer DEFAULT 0 NOT NULL,
	"product_discount_bps" integer DEFAULT 0 NOT NULL,
	"started_on" date NOT NULL,
	"comment" text,
	"paused_on" date,
	"resumes_on" date,
	"ends_at_period" boolean DEFAULT false NOT NULL,
	"ended_on" date,
	"end_reason" text,
	"ended_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_memberships_pause" CHECK ("clinic"."memberships"."resumes_on" is null or ("clinic"."memberships"."paused_on" is not null and "clinic"."memberships"."resumes_on" > "clinic"."memberships"."paused_on"))
);
--> statement-breakpoint
CREATE TABLE "clinic"."payrolls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"pay_day" date NOT NULL,
	"comment" text,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	CONSTRAINT "clinic_payrolls_span" CHECK ("clinic"."payrolls"."to_day" >= "clinic"."payrolls"."from_day")
);
--> statement-breakpoint
CREATE TABLE "clinic"."promotions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"percent" boolean NOT NULL,
	"value" bigint NOT NULL,
	"scope" text DEFAULT 'all' NOT NULL,
	"after_tax" boolean DEFAULT false NOT NULL,
	"service_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"item_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"package_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"employee_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"from_minute" smallint,
	"to_minute" smallint,
	"combinable" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_promotions_value" CHECK ("clinic"."promotions"."value" > 0 and (not "clinic"."promotions"."percent" or "clinic"."promotions"."value" <= 10000)),
	CONSTRAINT "clinic_promotions_scope" CHECK ("clinic"."promotions"."scope" in ('all', 'services', 'products')),
	CONSTRAINT "clinic_promotions_window" CHECK (("clinic"."promotions"."starts_on" is null or "clinic"."promotions"."ends_on" is null or "clinic"."promotions"."ends_on" >= "clinic"."promotions"."starts_on") and ("clinic"."promotions"."from_minute" is null) = ("clinic"."promotions"."to_minute" is null) and ("clinic"."promotions"."from_minute" is null or "clinic"."promotions"."to_minute" > "clinic"."promotions"."from_minute"))
);
--> statement-breakpoint
CREATE TABLE "clinic"."refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"refund_number" text NOT NULL,
	"ticket_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"employee_id" uuid,
	"qty" bigint NOT NULL,
	"amount" bigint NOT NULL,
	"net" bigint NOT NULL,
	"tax" bigint DEFAULT 0 NOT NULL,
	"extra_tax" bigint DEFAULT 0 NOT NULL,
	"tender" "clinic"."tender" NOT NULL,
	"tender_name" text,
	"reason" text NOT NULL,
	"return_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_refunds_adds_up" CHECK ("clinic"."refunds"."qty" > 0 and "clinic"."refunds"."amount" > 0 and "clinic"."refunds"."net" >= 0 and "clinic"."refunds"."tax" >= 0 and "clinic"."refunds"."extra_tax" >= 0 and "clinic"."refunds"."amount" = "clinic"."refunds"."net" + "clinic"."refunds"."tax" + "clinic"."refunds"."extra_tax"),
	CONSTRAINT "clinic_refunds_reason" CHECK (length(trim("clinic"."refunds"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."ticket_discounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text,
	"promotion_id" uuid,
	"reward_id" uuid,
	"amount" bigint NOT NULL,
	CONSTRAINT "clinic_ticket_discounts_amount" CHECK ("clinic"."ticket_discounts"."amount" > 0),
	CONSTRAINT "clinic_ticket_discounts_kind" CHECK ("clinic"."ticket_discounts"."kind" in ('client', 'membership', 'promotion', 'loyalty', 'ticket'))
);
--> statement-breakpoint
CREATE TABLE "clinic"."ticket_promotions" (
	"ticket_id" uuid NOT NULL,
	"promotion_id" uuid NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"added_by" uuid NOT NULL,
	CONSTRAINT "ticket_promotions_ticket_id_promotion_id_pk" PRIMARY KEY("ticket_id","promotion_id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."ticket_rewards" (
	"ticket_id" uuid NOT NULL,
	"reward_id" uuid NOT NULL,
	"points" integer NOT NULL,
	CONSTRAINT "ticket_rewards_ticket_id_reward_id_pk" PRIMARY KEY("ticket_id","reward_id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."access_level_users" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"level_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic"."access_levels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic"."employee_pay" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"hourly" bigint,
	"fixed" bigint DEFAULT 0 NOT NULL,
	"higher_of" boolean DEFAULT false NOT NULL,
	"profile_id" uuid,
	"service" jsonb DEFAULT '{"mode":"none","bps":0,"tiers":[]}'::jsonb NOT NULL,
	"product" jsonb DEFAULT '{"mode":"none","bps":0,"tiers":[]}'::jsonb NOT NULL,
	"package_sale" jsonb DEFAULT '{"mode":"none","bps":0,"tiers":[]}'::jsonb NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_employee_pay_hourly" CHECK ("clinic"."employee_pay"."hourly" is null or "clinic"."employee_pay"."hourly" >= 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."item_ordering" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"auto" boolean DEFAULT true NOT NULL,
	"hold_until" date,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic"."pay_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"service_id" uuid,
	"item_id" uuid,
	"percent" boolean NOT NULL,
	"value" bigint NOT NULL,
	CONSTRAINT "clinic_pay_exceptions_one" CHECK (("clinic"."pay_exceptions"."service_id" is null) <> ("clinic"."pay_exceptions"."item_id" is null)),
	CONSTRAINT "clinic_pay_exceptions_value" CHECK ("clinic"."pay_exceptions"."value" >= 0 and (not "clinic"."pay_exceptions"."percent" or "clinic"."pay_exceptions"."value" <= 10000))
);
--> statement-breakpoint
CREATE TABLE "clinic"."pay_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"service" jsonb DEFAULT '{"mode":"none","bps":0,"tiers":[]}'::jsonb NOT NULL,
	"product" jsonb DEFAULT '{"mode":"none","bps":0,"tiers":[]}'::jsonb NOT NULL,
	"package_sale" jsonb DEFAULT '{"mode":"none","bps":0,"tiers":[]}'::jsonb NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "clinic"."payroll_lines" (
	"payroll_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"regular_minutes" integer DEFAULT 0 NOT NULL,
	"overtime_minutes" integer DEFAULT 0 NOT NULL,
	"wage" bigint DEFAULT 0 NOT NULL,
	"fixed" bigint DEFAULT 0 NOT NULL,
	"service_sales" bigint DEFAULT 0 NOT NULL,
	"product_sales" bigint DEFAULT 0 NOT NULL,
	"commission" bigint DEFAULT 0 NOT NULL,
	"bonus" bigint DEFAULT 0 NOT NULL,
	"tips" bigint DEFAULT 0 NOT NULL,
	"total" bigint NOT NULL,
	"detail" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "payroll_lines_payroll_id_user_id_pk" PRIMARY KEY("payroll_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."purchase_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"unit_cost" bigint NOT NULL,
	"qty_ordered" bigint NOT NULL,
	"qty_received" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "clinic_purchase_order_lines_sane" CHECK ("clinic"."purchase_order_lines"."qty_ordered" > 0 and "clinic"."purchase_order_lines"."qty_received" >= 0 and "clinic"."purchase_order_lines"."unit_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "clinic"."purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_number" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_name" text NOT NULL,
	"due_on" date,
	"shipping" bigint DEFAULT 0 NOT NULL,
	"paid" boolean DEFAULT false NOT NULL,
	"comment" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text
);
--> statement-breakpoint
CREATE TABLE "clinic"."report_favorites" (
	"user_id" uuid NOT NULL,
	"report" text NOT NULL,
	CONSTRAINT "report_favorites_user_id_report_pk" PRIMARY KEY("user_id","report")
);
--> statement-breakpoint
CREATE TABLE "clinic"."time_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"in_at" timestamp with time zone NOT NULL,
	"out_at" timestamp with time zone,
	"comment" text,
	"replaces_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	CONSTRAINT "clinic_time_entries_span" CHECK ("clinic"."time_entries"."out_at" is null or "clinic"."time_entries"."out_at" > "clinic"."time_entries"."in_at")
);
--> statement-breakpoint
CREATE TABLE "clinic"."campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"audience" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"days" integer,
	"status" text DEFAULT 'draft' NOT NULL,
	"send_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_campaigns_status" CHECK ("clinic"."campaigns"."status" in ('draft', 'scheduled', 'active', 'done', 'cancelled')),
	CONSTRAINT "clinic_campaigns_channel" CHECK ("clinic"."campaigns"."channel" in ('email', 'whatsapp'))
);
--> statement-breakpoint
CREATE TABLE "clinic"."client_accounts" (
	"client_id" uuid PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"disabled_at" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic"."client_links" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"client_id" uuid NOT NULL,
	"ticket_id" uuid,
	"form_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_client_links_kind" CHECK ("clinic"."client_links"."kind" in ('visit', 'form', 'review', 'account', 'session', 'unsubscribe'))
);
--> statement-breakpoint
CREATE TABLE "clinic"."images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"owner_id" uuid,
	"caption" text,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "clinic_images_mime" CHECK ("clinic"."images"."mime" in ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "clinic_images_size" CHECK (octet_length("clinic"."images"."bytes") between 1 and 4194304)
);
--> statement-breakpoint
CREATE TABLE "clinic"."gift_card_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_number" text NOT NULL,
	"amount" bigint NOT NULL,
	"design" text DEFAULT 'plain' NOT NULL,
	"sender_name" text NOT NULL,
	"sender_phone" text NOT NULL,
	"sender_email" text,
	"recipient_name" text,
	"recipient_email" text,
	"recipient_phone" text,
	"message" text,
	"status" text DEFAULT 'waiting' NOT NULL,
	"gift_card_id" uuid,
	"ticket_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	CONSTRAINT "clinic_gift_card_orders_amount" CHECK ("clinic"."gift_card_orders"."amount" > 0),
	CONSTRAINT "clinic_gift_card_orders_status" CHECK ("clinic"."gift_card_orders"."status" in ('waiting', 'paid', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "clinic"."kiosks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "clinic"."messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"channel" text NOT NULL,
	"client_id" uuid,
	"employee_id" uuid,
	"ticket_id" uuid,
	"campaign_id" uuid,
	"recipient" text NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"dedupe_key" text,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_messages_status" CHECK ("clinic"."messages"."status" in ('queued', 'sent', 'failed', 'skipped')),
	CONSTRAINT "clinic_messages_channel" CHECK ("clinic"."messages"."channel" in ('email', 'whatsapp'))
);
--> statement-breakpoint
CREATE TABLE "clinic"."reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"ticket_id" uuid,
	"stars" smallint NOT NULL,
	"comment" text,
	"went_public" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reply" text,
	"replied_by" uuid,
	"replied_at" timestamp with time zone,
	"may_show" boolean DEFAULT false NOT NULL,
	"shown_at" timestamp with time zone,
	"shown_by" uuid,
	CONSTRAINT "clinic_reviews_shown" CHECK (("clinic"."reviews"."shown_at" is null) = ("clinic"."reviews"."shown_by" is null) and ("clinic"."reviews"."shown_at" is null or "clinic"."reviews"."may_show")),
	CONSTRAINT "clinic_reviews_stars" CHECK ("clinic"."reviews"."stars" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "clinic"."clients" DROP CONSTRAINT "clinic_clients_staff_named";--> statement-breakpoint
ALTER TABLE "clinic"."packages" DROP CONSTRAINT "clinic_packages_price";--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" DROP CONSTRAINT "clinic_ticket_lines_kind";--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" DROP CONSTRAINT "clinic_ticket_lines_redeemed_free";--> statement-breakpoint
ALTER TABLE "clinic"."ticket_payments" DROP CONSTRAINT "clinic_ticket_payments_sign";--> statement-breakpoint
ALTER TABLE "clinic"."tickets" DROP CONSTRAINT "clinic_tickets_staff_named";--> statement-breakpoint
ALTER TABLE "clinic"."client_package_items" ALTER COLUMN "service_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."client_packages" ALTER COLUMN "package_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."form_responses" ALTER COLUMN "taken_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."package_uses" ALTER COLUMN "ticket_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."client_package_items" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "unsubscribed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "province" text;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "gender" text;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "service_discount_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "product_discount_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "discount_note" text;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "key_dates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "referral_credited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "referral_credited_by" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "on_site" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "on_book" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "contractor" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "birthday" date;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "hired_on" date;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "left_on" date;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "notify_email" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "services" jsonb;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "reports" jsonb;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."settings" ADD COLUMN "options" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."shift_days" ADD COLUMN "break_start" smallint;--> statement-breakpoint
ALTER TABLE "clinic"."shift_days" ADD COLUMN "break_end" smallint;--> statement-breakpoint
ALTER TABLE "clinic"."shifts" ADD COLUMN "break_start" smallint;--> statement-breakpoint
ALTER TABLE "clinic"."shifts" ADD COLUMN "break_end" smallint;--> statement-breakpoint
ALTER TABLE "clinic"."forms" ADD COLUMN "auto_send" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."forms" ADD COLUMN "show_logo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."forms" ADD COLUMN "draft" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."package_uses" ADD COLUMN "comment" text;--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD COLUMN "price_mode" text DEFAULT 'fixed' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD COLUMN "discount_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD COLUMN "auto_redeem" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."resources" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "clinic"."resources" ADD COLUMN "hours" jsonb;--> statement-breakpoint
ALTER TABLE "clinic"."resources" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "days" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "setup_minutes" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "processing_minutes" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "backbar" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "backbar_after" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "bonus" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "prepaid_offers" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "video" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "free_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "free_to" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "manual_discount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "extra_taxes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "uses_package_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "prepaid_service_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "prepaid_qty" integer;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "uses_prepaid" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "membership_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD COLUMN "membership_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_payments" ADD COLUMN "tender_name" text;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD COLUMN "settled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD COLUMN "settled_by" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD COLUMN "payroll_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD COLUMN "removed_by" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "referred_by" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "meeting_url" text;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "skip_standing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "ticket_discount_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "ticket_discount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "payer_client_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "extra_tax" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "extra_taxes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."time_blocks" ADD COLUMN "ticket_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD COLUMN "alternatives" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD COLUMN "arrived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinic"."closed_days" ADD CONSTRAINT "closed_days_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."form_files" ADD CONSTRAINT "form_files_response_id_form_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "clinic"."form_responses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."package_products" ADD CONSTRAINT "package_products_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "clinic"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_staff_terms" ADD CONSTRAINT "service_staff_terms_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_staff_terms" ADD CONSTRAINT "service_staff_terms_user_id_employees_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_taxes" ADD CONSTRAINT "service_taxes_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_taxes" ADD CONSTRAINT "service_taxes_tax_id_taxes_id_fk" FOREIGN KEY ("tax_id") REFERENCES "clinic"."taxes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."drawer_counts" ADD CONSTRAINT "drawer_counts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."drawer_counts" ADD CONSTRAINT "drawer_counts_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."drawer_entries" ADD CONSTRAINT "drawer_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."drawer_entries" ADD CONSTRAINT "drawer_entries_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."expenses" ADD CONSTRAINT "expenses_drawer_entry_id_drawer_entries_id_fk" FOREIGN KEY ("drawer_entry_id") REFERENCES "clinic"."drawer_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."expenses" ADD CONSTRAINT "expenses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."expenses" ADD CONSTRAINT "expenses_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."loyalty_entries" ADD CONSTRAINT "loyalty_entries_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."loyalty_entries" ADD CONSTRAINT "loyalty_entries_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."loyalty_entries" ADD CONSTRAINT "loyalty_entries_referred_id_clients_id_fk" FOREIGN KEY ("referred_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."loyalty_entries" ADD CONSTRAINT "loyalty_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."loyalty_rewards" ADD CONSTRAINT "loyalty_rewards_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_periods" ADD CONSTRAINT "membership_periods_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "clinic"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_periods" ADD CONSTRAINT "membership_periods_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_plan_services" ADD CONSTRAINT "membership_plan_services_plan_id_membership_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "clinic"."membership_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_plan_services" ADD CONSTRAINT "membership_plan_services_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_plans" ADD CONSTRAINT "membership_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_uses" ADD CONSTRAINT "membership_uses_period_id_membership_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "clinic"."membership_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_uses" ADD CONSTRAINT "membership_uses_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_uses" ADD CONSTRAINT "membership_uses_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_uses" ADD CONSTRAINT "membership_uses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."memberships" ADD CONSTRAINT "memberships_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."memberships" ADD CONSTRAINT "memberships_plan_id_membership_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "clinic"."membership_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."memberships" ADD CONSTRAINT "memberships_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."memberships" ADD CONSTRAINT "memberships_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."payrolls" ADD CONSTRAINT "payrolls_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."payrolls" ADD CONSTRAINT "payrolls_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."promotions" ADD CONSTRAINT "promotions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."refunds" ADD CONSTRAINT "refunds_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."refunds" ADD CONSTRAINT "refunds_line_id_ticket_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "clinic"."ticket_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."refunds" ADD CONSTRAINT "refunds_employee_id_employees_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."refunds" ADD CONSTRAINT "refunds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_discounts" ADD CONSTRAINT "ticket_discounts_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_discounts" ADD CONSTRAINT "ticket_discounts_line_id_ticket_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "clinic"."ticket_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_discounts" ADD CONSTRAINT "ticket_discounts_promotion_id_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "clinic"."promotions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_discounts" ADD CONSTRAINT "ticket_discounts_reward_id_loyalty_rewards_id_fk" FOREIGN KEY ("reward_id") REFERENCES "clinic"."loyalty_rewards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_promotions" ADD CONSTRAINT "ticket_promotions_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_promotions" ADD CONSTRAINT "ticket_promotions_promotion_id_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "clinic"."promotions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_promotions" ADD CONSTRAINT "ticket_promotions_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_rewards" ADD CONSTRAINT "ticket_rewards_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_rewards" ADD CONSTRAINT "ticket_rewards_reward_id_loyalty_rewards_id_fk" FOREIGN KEY ("reward_id") REFERENCES "clinic"."loyalty_rewards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."access_level_users" ADD CONSTRAINT "access_level_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."access_level_users" ADD CONSTRAINT "access_level_users_level_id_access_levels_id_fk" FOREIGN KEY ("level_id") REFERENCES "clinic"."access_levels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."access_levels" ADD CONSTRAINT "access_levels_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."employee_pay" ADD CONSTRAINT "employee_pay_user_id_employees_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."employee_pay" ADD CONSTRAINT "employee_pay_profile_id_pay_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "clinic"."pay_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."employee_pay" ADD CONSTRAINT "employee_pay_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."item_ordering" ADD CONSTRAINT "item_ordering_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."pay_exceptions" ADD CONSTRAINT "pay_exceptions_user_id_employees_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."pay_exceptions" ADD CONSTRAINT "pay_exceptions_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."payroll_lines" ADD CONSTRAINT "payroll_lines_payroll_id_payrolls_id_fk" FOREIGN KEY ("payroll_id") REFERENCES "clinic"."payrolls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."payroll_lines" ADD CONSTRAINT "payroll_lines_user_id_employees_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_order_id_purchase_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "clinic"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."purchase_orders" ADD CONSTRAINT "purchase_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."report_favorites" ADD CONSTRAINT "report_favorites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_entries" ADD CONSTRAINT "time_entries_user_id_employees_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_entries" ADD CONSTRAINT "time_entries_replaces_id_time_entries_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "clinic"."time_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_entries" ADD CONSTRAINT "time_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_entries" ADD CONSTRAINT "time_entries_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."campaigns" ADD CONSTRAINT "campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_accounts" ADD CONSTRAINT "client_accounts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_links" ADD CONSTRAINT "client_links_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_links" ADD CONSTRAINT "client_links_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."client_links" ADD CONSTRAINT "client_links_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "clinic"."forms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."images" ADD CONSTRAINT "images_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_card_orders" ADD CONSTRAINT "gift_card_orders_gift_card_id_gift_cards_id_fk" FOREIGN KEY ("gift_card_id") REFERENCES "clinic"."gift_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_card_orders" ADD CONSTRAINT "gift_card_orders_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_card_orders" ADD CONSTRAINT "gift_card_orders_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."kiosks" ADD CONSTRAINT "kiosks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."messages" ADD CONSTRAINT "messages_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."messages" ADD CONSTRAINT "messages_employee_id_employees_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."messages" ADD CONSTRAINT "messages_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."messages" ADD CONSTRAINT "messages_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "clinic"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."messages" ADD CONSTRAINT "messages_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."messages" ADD CONSTRAINT "messages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."reviews" ADD CONSTRAINT "reviews_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."reviews" ADD CONSTRAINT "reviews_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."reviews" ADD CONSTRAINT "reviews_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."reviews" ADD CONSTRAINT "reviews_replied_by_users_id_fk" FOREIGN KEY ("replied_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."reviews" ADD CONSTRAINT "reviews_shown_by_users_id_fk" FOREIGN KEY ("shown_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clinic_form_files_response_idx" ON "clinic"."form_files" USING btree ("response_id");--> statement-breakpoint
CREATE INDEX "clinic_drawer_counts_to_idx" ON "clinic"."drawer_counts" USING btree ("to_at");--> statement-breakpoint
CREATE INDEX "clinic_drawer_entries_created_idx" ON "clinic"."drawer_entries" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "clinic_expenses_day_idx" ON "clinic"."expenses" USING btree ("day");--> statement-breakpoint
CREATE INDEX "clinic_loyalty_entries_client_idx" ON "clinic"."loyalty_entries" USING btree ("client_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_loyalty_entries_referral_once" ON "clinic"."loyalty_entries" USING btree ("referred_id") WHERE "clinic"."loyalty_entries"."kind" = 'referral';--> statement-breakpoint
CREATE INDEX "clinic_membership_periods_membership_idx" ON "clinic"."membership_periods" USING btree ("membership_id","starts_on");--> statement-breakpoint
CREATE INDEX "clinic_membership_uses_period_idx" ON "clinic"."membership_uses" USING btree ("period_id");--> statement-breakpoint
CREATE INDEX "clinic_memberships_client_idx" ON "clinic"."memberships" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_memberships_one_running" ON "clinic"."memberships" USING btree ("client_id") WHERE "clinic"."memberships"."ended_on" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_refunds_number_idx" ON "clinic"."refunds" USING btree ("refund_number");--> statement-breakpoint
CREATE INDEX "clinic_refunds_ticket_idx" ON "clinic"."refunds" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "clinic_refunds_created_idx" ON "clinic"."refunds" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "clinic_ticket_discounts_ticket_idx" ON "clinic"."ticket_discounts" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "clinic_ticket_discounts_line_idx" ON "clinic"."ticket_discounts" USING btree ("line_id");--> statement-breakpoint
CREATE INDEX "clinic_ticket_promotions_promotion_idx" ON "clinic"."ticket_promotions" USING btree ("promotion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_access_levels_name_idx" ON "clinic"."access_levels" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "clinic_pay_exceptions_user_idx" ON "clinic"."pay_exceptions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "clinic_purchase_order_lines_order_idx" ON "clinic"."purchase_order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_purchase_orders_number_idx" ON "clinic"."purchase_orders" USING btree ("order_number");--> statement-breakpoint
CREATE INDEX "clinic_time_entries_user_idx" ON "clinic"."time_entries" USING btree ("user_id","in_at");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_time_entries_one_open" ON "clinic"."time_entries" USING btree ("user_id") WHERE "clinic"."time_entries"."out_at" is null and "clinic"."time_entries"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "clinic_client_links_client_idx" ON "clinic"."client_links" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "clinic_images_kind_idx" ON "clinic"."images" USING btree ("kind","owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_gift_card_orders_number_idx" ON "clinic"."gift_card_orders" USING btree ("order_number");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_kiosks_token_idx" ON "clinic"."kiosks" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_messages_dedupe_idx" ON "clinic"."messages" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "clinic_messages_queue_idx" ON "clinic"."messages" USING btree ("due_at") WHERE "clinic"."messages"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "clinic_messages_client_idx" ON "clinic"."messages" USING btree ("client_id","created_at");--> statement-breakpoint
CREATE INDEX "clinic_messages_ticket_idx" ON "clinic"."messages" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_reviews_one_per_visit" ON "clinic"."reviews" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "clinic_reviews_created_idx" ON "clinic"."reviews" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD CONSTRAINT "clients_referral_credited_by_users_id_fk" FOREIGN KEY ("referral_credited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ADD CONSTRAINT "employees_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."resources" ADD CONSTRAINT "resources_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_uses_package_id_packages_id_fk" FOREIGN KEY ("uses_package_id") REFERENCES "clinic"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_prepaid_service_id_services_id_fk" FOREIGN KEY ("prepaid_service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_membership_plan_id_membership_plans_id_fk" FOREIGN KEY ("membership_plan_id") REFERENCES "clinic"."membership_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "ticket_lines_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "clinic"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD CONSTRAINT "ticket_tips_settled_by_users_id_fk" FOREIGN KEY ("settled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD CONSTRAINT "ticket_tips_payroll_id_payrolls_id_fk" FOREIGN KEY ("payroll_id") REFERENCES "clinic"."payrolls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."ticket_tips" ADD CONSTRAINT "ticket_tips_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "tickets_referred_by_clients_id_fk" FOREIGN KEY ("referred_by") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "tickets_payer_client_id_clients_id_fk" FOREIGN KEY ("payer_client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."time_blocks" ADD CONSTRAINT "time_blocks_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clinic_time_blocks_ticket_idx" ON "clinic"."time_blocks" USING btree ("ticket_id");--> statement-breakpoint
ALTER TABLE "clinic"."client_package_items" ADD CONSTRAINT "clinic_client_package_items_one" CHECK (("clinic"."client_package_items"."service_id" is null) <> ("clinic"."client_package_items"."item_id" is null));--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD CONSTRAINT "clinic_clients_discounts" CHECK ("clinic"."clients"."service_discount_bps" between 0 and 10000 and "clinic"."clients"."product_discount_bps" between 0 and 10000);--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD CONSTRAINT "clinic_clients_staff_named" CHECK ("clinic"."clients"."source" <> 'staff' or "clinic"."clients"."created_by" is not null);--> statement-breakpoint
ALTER TABLE "clinic"."shifts" ADD CONSTRAINT "clinic_shifts_break" CHECK (("clinic"."shifts"."break_start" is null) = ("clinic"."shifts"."break_end" is null) and ("clinic"."shifts"."break_start" is null or ("clinic"."shifts"."break_start" >= "clinic"."shifts"."start_minute" and "clinic"."shifts"."break_end" > "clinic"."shifts"."break_start" and "clinic"."shifts"."break_end" <= "clinic"."shifts"."end_minute")));--> statement-breakpoint
ALTER TABLE "clinic"."package_uses" ADD CONSTRAINT "clinic_package_uses_explained" CHECK ("clinic"."package_uses"."ticket_id" is not null or length(trim(coalesce("clinic"."package_uses"."comment", ''))) > 0);--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD CONSTRAINT "clinic_packages_mode" CHECK ("clinic"."packages"."price_mode" in ('fixed', 'percent', 'full'));--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD CONSTRAINT "clinic_packages_price" CHECK ("clinic"."packages"."price" >= 0 and "clinic"."packages"."discount_bps" between 0 and 10000);--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD CONSTRAINT "clinic_services_days" CHECK ("clinic"."services"."days" between 1 and 30 and ("clinic"."services"."days" = 1 or not "clinic"."services"."online_bookable"));--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD CONSTRAINT "clinic_services_processing" CHECK ("clinic"."services"."setup_minutes" >= 0 and "clinic"."services"."processing_minutes" >= 0 and "clinic"."services"."setup_minutes" + "clinic"."services"."processing_minutes" <= "clinic"."services"."duration_minutes");--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD CONSTRAINT "clinic_services_pay" CHECK ("clinic"."services"."backbar" >= 0 and "clinic"."services"."bonus" >= 0);--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "clinic_ticket_lines_prepaid" CHECK (("clinic"."ticket_lines"."prepaid_service_id" is null) = ("clinic"."ticket_lines"."prepaid_qty" is null) and ("clinic"."ticket_lines"."prepaid_qty" is null or ("clinic"."ticket_lines"."prepaid_qty" > 0 and "clinic"."ticket_lines"."package_id" is null and "clinic"."ticket_lines"."qty" = 1)));--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "clinic_ticket_lines_member_free" CHECK ("clinic"."ticket_lines"."membership_id" is null or "clinic"."ticket_lines"."kind"::text = 'membership' or ("clinic"."ticket_lines"."kind" = 'service' and "clinic"."ticket_lines"."unit_price" = 0 and "clinic"."ticket_lines"."redeems_item_id" is null));--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "clinic_ticket_lines_manual" CHECK ("clinic"."ticket_lines"."manual_discount" between 0 and "clinic"."ticket_lines"."discount");--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "clinic_ticket_lines_free_time" CHECK (("clinic"."ticket_lines"."free_from" is null) = ("clinic"."ticket_lines"."free_to" is null) and ("clinic"."ticket_lines"."free_from" is null or ("clinic"."ticket_lines"."free_from" >= "clinic"."ticket_lines"."starts_at" and "clinic"."ticket_lines"."free_to" > "clinic"."ticket_lines"."free_from" and "clinic"."ticket_lines"."free_to" <= "clinic"."ticket_lines"."ends_at")));--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "clinic_ticket_lines_kind" CHECK (("clinic"."ticket_lines"."kind" = 'service') = ("clinic"."ticket_lines"."service_id" is not null)
        and ("clinic"."ticket_lines"."kind" = 'package') = ("clinic"."ticket_lines"."package_id" is not null or "clinic"."ticket_lines"."prepaid_service_id" is not null)
        and ("clinic"."ticket_lines"."kind" = 'product') = ("clinic"."ticket_lines"."item_id" is not null)
        and ("clinic"."ticket_lines"."kind" = 'gift_card') = ("clinic"."ticket_lines"."gift_card_code" is not null)
        and ("clinic"."ticket_lines"."kind"::text = 'membership') = ("clinic"."ticket_lines"."membership_plan_id" is not null));--> statement-breakpoint
ALTER TABLE "clinic"."ticket_lines" ADD CONSTRAINT "clinic_ticket_lines_redeemed_free" CHECK (("clinic"."ticket_lines"."redeems_item_id" is null and "clinic"."ticket_lines"."uses_package_id" is null and not "clinic"."ticket_lines"."uses_prepaid") or ("clinic"."ticket_lines"."kind" in ('service', 'product') and "clinic"."ticket_lines"."unit_price" = 0));--> statement-breakpoint
ALTER TABLE "clinic"."ticket_payments" ADD CONSTRAINT "clinic_ticket_payments_sign" CHECK (("clinic"."ticket_payments"."kind" = 'refund' and "clinic"."ticket_payments"."amount" < 0) or ("clinic"."ticket_payments"."kind"::text = 'correction' and "clinic"."ticket_payments"."amount" <> 0) or ("clinic"."ticket_payments"."kind" in ('payment', 'deposit') and "clinic"."ticket_payments"."amount" > 0));--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "clinic_tickets_discount" CHECK ("clinic"."tickets"."ticket_discount_bps" between 0 and 10000 and "clinic"."tickets"."ticket_discount" >= 0 and ("clinic"."tickets"."ticket_discount_bps" = 0 or "clinic"."tickets"."ticket_discount" = 0));--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "clinic_tickets_staff_named" CHECK ("clinic"."tickets"."source" <> 'staff' or "clinic"."tickets"."created_by" is not null);