CREATE TABLE "clinic"."discount_levels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"service_discount_bps" integer DEFAULT 0 NOT NULL,
	"product_discount_bps" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_discount_levels_rates" CHECK ("clinic"."discount_levels"."service_discount_bps" between 0 and 10000 and "clinic"."discount_levels"."product_discount_bps" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD COLUMN "discount_level_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_discount_levels_name_idx" ON "clinic"."discount_levels" USING btree (lower("name")) WHERE "clinic"."discount_levels"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "clinic"."clients" ADD CONSTRAINT "clients_discount_level_id_discount_levels_id_fk" FOREIGN KEY ("discount_level_id") REFERENCES "clinic"."discount_levels"("id") ON DELETE no action ON UPDATE no action;