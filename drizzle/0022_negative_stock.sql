CREATE TABLE "stock_debt_fills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"debt_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"qty" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_debt_fills_qty_positive" CHECK ("stock_debt_fills"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_debts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sale_line_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"qty" bigint NOT NULL,
	"settled_qty" bigint DEFAULT 0 NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_debts_qty_positive" CHECK ("stock_debts"."qty" > 0),
	CONSTRAINT "stock_debts_settled_within" CHECK ("stock_debts"."settled_qty" >= 0 and "stock_debts"."settled_qty" <= "stock_debts"."qty")
);
--> statement-breakpoint
ALTER TABLE "sale_lines" ALTER COLUMN "batch_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "allow_negative_stock" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_debt_fills" ADD CONSTRAINT "stock_debt_fills_debt_id_stock_debts_id_fk" FOREIGN KEY ("debt_id") REFERENCES "public"."stock_debts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_debt_fills" ADD CONSTRAINT "stock_debt_fills_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_debts" ADD CONSTRAINT "stock_debts_sale_line_id_sale_lines_id_fk" FOREIGN KEY ("sale_line_id") REFERENCES "public"."sale_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_debts" ADD CONSTRAINT "stock_debts_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_debts" ADD CONSTRAINT "stock_debts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_debt_fills_debt_idx" ON "stock_debt_fills" USING btree ("debt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_debts_sale_line_idx" ON "stock_debts" USING btree ("sale_line_id");--> statement-breakpoint
CREATE INDEX "stock_debts_open_idx" ON "stock_debts" USING btree ("item_id","branch_id") WHERE "stock_debts"."cancelled_at" is null and "stock_debts"."settled_qty" < "stock_debts"."qty";