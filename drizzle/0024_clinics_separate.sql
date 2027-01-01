CREATE TABLE "clinic"."shared_records" (
	"record_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	CONSTRAINT "shared_records_record_id_branch_id_pk" PRIMARY KEY("record_id","branch_id")
);
--> statement-breakpoint
DROP INDEX "categories_name_lower_idx";--> statement-breakpoint
DROP INDEX "history_imports_active_hash_idx";--> statement-breakpoint
DROP INDEX "item_barcodes_barcode_idx";--> statement-breakpoint
DROP INDEX "items_code_lower_idx";--> statement-breakpoint
DROP INDEX "suppliers_name_lower_idx";--> statement-breakpoint
DROP INDEX "clinic"."clinic_clients_number_idx";--> statement-breakpoint
DROP INDEX "clinic"."clinic_service_categories_name_idx";--> statement-breakpoint
DROP INDEX "clinic"."clinic_services_code_idx";--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "item_barcodes" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "clinics_separate" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."forms" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."gift_cards" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."service_categories" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."loyalty_rewards" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."membership_plans" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."promotions" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."campaigns" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."gift_card_orders" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."messages" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."shared_records" ADD CONSTRAINT "shared_records_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_barcodes" ADD CONSTRAINT "item_barcodes_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD CONSTRAINT "clients_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."forms" ADD CONSTRAINT "forms_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_cards" ADD CONSTRAINT "gift_cards_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."packages" ADD CONSTRAINT "packages_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."service_categories" ADD CONSTRAINT "service_categories_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."services" ADD CONSTRAINT "services_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."loyalty_rewards" ADD CONSTRAINT "loyalty_rewards_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."membership_plans" ADD CONSTRAINT "membership_plans_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."promotions" ADD CONSTRAINT "promotions_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."campaigns" ADD CONSTRAINT "campaigns_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."gift_card_orders" ADD CONSTRAINT "gift_card_orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."messages" ADD CONSTRAINT "messages_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "history_imports_active_hash_idx" ON "history_imports" USING btree ("branch_id","file_hash") WHERE "history_imports"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "categories_name_lower_idx" ON "categories" USING btree ("branch_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "item_barcodes_barcode_idx" ON "item_barcodes" USING btree ("barcode","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "items_code_lower_idx" ON "items" USING btree ("branch_id",lower("code"));--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_name_lower_idx" ON "suppliers" USING btree ("branch_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_clients_number_idx" ON "clinic"."clients" USING btree ("branch_id","client_number");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_service_categories_name_idx" ON "clinic"."service_categories" USING btree ("branch_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_services_code_idx" ON "clinic"."services" USING btree ("branch_id",lower("code"));--> statement-breakpoint
-- Document numbers: one clinic's own once the clinics are separate, so a number
-- is unique within its clinic. Number first: the next one is found by reading back
-- from the highest, whichever clinics it counts.
DROP INDEX "disposals_number_idx";--> statement-breakpoint
DROP INDEX "stock_counts_number_idx";--> statement-breakpoint
DROP INDEX "returns_number_idx";--> statement-breakpoint
DROP INDEX "sales_number_idx";--> statement-breakpoint
DROP INDEX "history_imports_number_idx";--> statement-breakpoint
DROP INDEX "panel_entries_number_idx";--> statement-breakpoint
DROP INDEX "clinic"."clinic_tickets_number_idx";--> statement-breakpoint
DROP INDEX "clinic"."clinic_refunds_number_idx";--> statement-breakpoint
DROP INDEX "clinic"."clinic_purchase_orders_number_idx";--> statement-breakpoint
DROP INDEX "clinic"."clinic_gift_card_orders_number_idx";--> statement-breakpoint
ALTER TABLE "disposals" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "returns" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."refunds" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "disposals" ADD CONSTRAINT "disposals_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "returns" ADD CONSTRAINT "returns_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."refunds" ADD CONSTRAINT "refunds_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "disposals_number_idx" ON "disposals" USING btree ("disposal_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_counts_number_idx" ON "stock_counts" USING btree ("count_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "returns_number_idx" ON "returns" USING btree ("return_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_number_idx" ON "sales" USING btree ("sale_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "history_imports_number_idx" ON "history_imports" USING btree ("import_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "panel_entries_number_idx" ON "panel_entries" USING btree ("entry_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_tickets_number_idx" ON "clinic"."tickets" USING btree ("ticket_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_refunds_number_idx" ON "clinic"."refunds" USING btree ("refund_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_purchase_orders_number_idx" ON "clinic"."purchase_orders" USING btree ("order_number","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_gift_card_orders_number_idx" ON "clinic"."gift_card_orders" USING btree ("order_number","branch_id");--> statement-breakpoint
-- Settings, pictures, taxes and pay, a clinic's own once the clinics are separate.
-- The one row of settings there is becomes the main clinic's. A run of pay that
-- names no clinic paid everybody.
ALTER TABLE "clinic"."settings" DROP CONSTRAINT "clinic_settings_singleton";--> statement-breakpoint
ALTER TABLE "clinic"."settings" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "clinic"."settings" ADD COLUMN "branch_id" uuid PRIMARY KEY DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."taxes" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."payrolls" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "clinic"."pay_profiles" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."images" ADD COLUMN "branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinic"."settings" ADD CONSTRAINT "settings_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."taxes" ADD CONSTRAINT "taxes_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."payrolls" ADD CONSTRAINT "payrolls_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."pay_profiles" ADD CONSTRAINT "pay_profiles_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."images" ADD CONSTRAINT "images_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Where each record already there belongs. Everything was made on one shared
-- list, so it is the main clinic's unless it has plainly only ever been another's:
-- a client never seen anywhere else, a card another clinic sold, a service only
-- one clinic offers.
UPDATE "clinic"."clients" c SET "branch_id" = s."at" FROM (
	SELECT "client_id", min("branch_id"::text)::uuid AS "at" FROM (
		SELECT "client_id", "branch_id" FROM "clinic"."tickets" UNION SELECT "client_id", "branch_id" FROM "clinic"."waitlist"
	) v WHERE "client_id" IS NOT NULL GROUP BY "client_id" HAVING count(DISTINCT "branch_id") = 1
) s WHERE s."client_id" = c."id" AND s."at" <> c."branch_id";--> statement-breakpoint
UPDATE "clinic"."gift_cards" g SET "branch_id" = t."branch_id" FROM "clinic"."tickets" t WHERE t."id" = g."ticket_id" AND t."branch_id" <> g."branch_id";--> statement-breakpoint
UPDATE "clinic"."services" v SET "branch_id" = s."at" FROM (
	SELECT "service_id", min("branch_id"::text)::uuid AS "at" FROM "clinic"."service_branches" GROUP BY "service_id" HAVING count(*) = 1
) s WHERE s."service_id" = v."id" AND s."at" <> v."branch_id";--> statement-breakpoint
-- The three documents that found their clinic through what they were made for.
UPDATE "returns" r SET "branch_id" = s."branch_id" FROM "sales" s WHERE s."id" = r."sale_id" AND s."branch_id" <> r."branch_id";--> statement-breakpoint
UPDATE "disposals" d SET "branch_id" = b."branch_id" FROM "batches" b WHERE b."id" = d."batch_id" AND b."branch_id" <> d."branch_id";--> statement-breakpoint
UPDATE "clinic"."refunds" r SET "branch_id" = t."branch_id" FROM "clinic"."tickets" t WHERE t."id" = r."ticket_id" AND t."branch_id" <> r."branch_id";
