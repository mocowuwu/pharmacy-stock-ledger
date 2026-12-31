ALTER TYPE "public"."movement_type" ADD VALUE 'transfer_out';--> statement-breakpoint
ALTER TYPE "public"."movement_type" ADD VALUE 'transfer_in';--> statement-breakpoint
CREATE TABLE "stock_transfer_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transfer_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"qty" bigint NOT NULL,
	"target_batch_id" uuid,
	CONSTRAINT "stock_transfer_lines_qty" CHECK ("stock_transfer_lines"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transfer_number" text NOT NULL,
	"from_branch_id" uuid NOT NULL,
	"to_branch_id" uuid NOT NULL,
	"notes" text,
	"sent_by" uuid NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"received_by" uuid,
	"received_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "stock_transfers_two_clinics" CHECK ("stock_transfers"."from_branch_id" <> "stock_transfers"."to_branch_id"),
	CONSTRAINT "stock_transfers_one_end" CHECK ("stock_transfers"."received_at" is null or "stock_transfers"."cancelled_at" is null),
	CONSTRAINT "stock_transfers_received_by" CHECK (("stock_transfers"."received_at" is null) = ("stock_transfers"."received_by" is null)),
	CONSTRAINT "stock_transfers_cancel_is_explained" CHECK (("stock_transfers"."cancelled_at" is null) = ("stock_transfers"."cancelled_by" is null) and ("stock_transfers"."cancelled_at" is null or length(trim("stock_transfers"."cancel_reason")) > 0))
);
--> statement-breakpoint
CREATE TABLE "clinic"."branch_users" (
	"user_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	CONSTRAINT "branch_users_user_id_branch_id_pk" PRIMARY KEY("user_id","branch_id")
);
--> statement-breakpoint
CREATE TABLE "clinic"."service_branches" (
	"service_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	CONSTRAINT "service_branches_service_id_branch_id_pk" PRIMARY KEY("service_id","branch_id")
);
--> statement-breakpoint
DROP INDEX "batches_item_lot_supplier_idx";--> statement-breakpoint
DROP INDEX "alerts_live_subject_idx";--> statement-breakpoint
DROP INDEX "clinic"."clinic_tickets_starts_idx";--> statement-breakpoint
-- The clinic every install already has. Everything recorded so far is filed under it by
-- the default of the new columns, so no row of the ledger is rewritten. A blank name
-- means the business's own.
INSERT INTO "clinic"."branches" ("id", "name", "sort_order") VALUES ('00000000-0000-4000-8000-000000000001', '', -1) ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "clinic"."employees" SET "branch_id" = '00000000-0000-4000-8000-000000000001' WHERE "branch_id" IS NULL;--> statement-breakpoint
UPDATE "clinic"."resources" SET "branch_id" = '00000000-0000-4000-8000-000000000001' WHERE "branch_id" IS NULL;--> statement-breakpoint
ALTER TABLE "clinic"."employees" ALTER COLUMN "branch_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';--> statement-breakpoint
ALTER TABLE "clinic"."employees" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."closed_days" DROP CONSTRAINT "closed_days_pkey";--> statement-breakpoint
ALTER TABLE "clinic"."resources" ALTER COLUMN "branch_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';--> statement-breakpoint
ALTER TABLE "clinic"."resources" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "transfer_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "history_imports" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "panel_entries" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."branches" ADD COLUMN "licence_number" text;--> statement-breakpoint
ALTER TABLE "clinic"."branches" ADD COLUMN "online" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."branches" ADD COLUMN "stock_branch_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."shift_days" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."shifts" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."closed_days" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."closed_days" ADD CONSTRAINT "clinic_closed_days_pk" PRIMARY KEY("day","branch_id");--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."drawer_counts" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."drawer_entries" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."expenses" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."purchase_orders" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."kiosks" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_transfer_id_stock_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."stock_transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_target_batch_id_batches_id_fk" FOREIGN KEY ("target_batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_branch_id_branches_id_fk" FOREIGN KEY ("from_branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_branch_id_branches_id_fk" FOREIGN KEY ("to_branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."branch_users" ADD CONSTRAINT "branch_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."branch_users" ADD CONSTRAINT "branch_users_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_branches" ADD CONSTRAINT "service_branches_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "clinic"."services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_branches" ADD CONSTRAINT "service_branches_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_lines_batch_idx" ON "stock_transfer_lines" USING btree ("transfer_id","batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfers_number_idx" ON "stock_transfers" USING btree ("transfer_number");--> statement-breakpoint
CREATE INDEX "stock_transfers_sent_idx" ON "stock_transfers" USING btree ("sent_at");--> statement-breakpoint
CREATE INDEX "clinic_branch_users_branch_idx" ON "clinic"."branch_users" USING btree ("branch_id");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_transfer_id_stock_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."stock_transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history_imports" ADD CONSTRAINT "history_imports_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "panel_entries" ADD CONSTRAINT "panel_entries_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."branches" ADD CONSTRAINT "branches_stock_branch_id_branches_id_fk" FOREIGN KEY ("stock_branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."shift_days" ADD CONSTRAINT "shift_days_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."shifts" ADD CONSTRAINT "shifts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."closed_days" ADD CONSTRAINT "closed_days_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."tickets" ADD CONSTRAINT "tickets_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."waitlist" ADD CONSTRAINT "waitlist_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."drawer_counts" ADD CONSTRAINT "drawer_counts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."drawer_entries" ADD CONSTRAINT "drawer_entries_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."expenses" ADD CONSTRAINT "expenses_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."purchase_orders" ADD CONSTRAINT "purchase_orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."kiosks" ADD CONSTRAINT "kiosks_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "batches_branch_idx" ON "batches" USING btree ("branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "batches_item_lot_supplier_idx" ON "batches" USING btree ("item_id","lot_number","supplier_id","branch_id") WHERE "batches"."lot_number" is not null and "batches"."parent_batch_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_live_subject_idx" ON "alerts" USING btree ("type","item_id","branch_id",coalesce("batch_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "alerts"."status" <> 'resolved';--> statement-breakpoint
CREATE INDEX "clinic_tickets_starts_idx" ON "clinic"."tickets" USING btree ("branch_id","starts_at");--> statement-breakpoint
ALTER TABLE "clinic"."branches" ADD CONSTRAINT "clinic_branches_name" CHECK ("clinic"."branches"."id" = '00000000-0000-4000-8000-000000000001'::uuid or length(trim("clinic"."branches"."name")) > 0);--> statement-breakpoint
ALTER TABLE "clinic"."branches" ADD CONSTRAINT "clinic_branches_main_stays" CHECK ("clinic"."branches"."id" <> '00000000-0000-4000-8000-000000000001'::uuid or "clinic"."branches"."archived_at" is null);--> statement-breakpoint
ALTER TABLE "clinic"."branches" ADD CONSTRAINT "clinic_branches_shelf" CHECK ("clinic"."branches"."stock_branch_id" is null or "clinic"."branches"."stock_branch_id" <> "clinic"."branches"."id");--> statement-breakpoint
ALTER TABLE "device_passes" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "offline_sale_reviews" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "device_passes" ADD CONSTRAINT "device_passes_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offline_sale_reviews" ADD CONSTRAINT "offline_sale_reviews_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;