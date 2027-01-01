CREATE TABLE "clinic"."history_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"number" integer NOT NULL,
	"day" date NOT NULL,
	"staff_name" text NOT NULL,
	"in_time" text,
	"out_time" text,
	"minutes" integer,
	"comment" text,
	"imported_by" uuid NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_history_hours_minutes" CHECK ("clinic"."history_hours"."minutes" is null or "clinic"."history_hours"."minutes" between 0 and 1440)
);
--> statement-breakpoint
CREATE TABLE "clinic"."history_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"qty" integer NOT NULL,
	"total" bigint NOT NULL,
	"staff_name" text,
	CONSTRAINT "clinic_history_lines_kind" CHECK ("clinic"."history_lines"."kind" in ('service', 'product', 'discount', 'returned', 'credit', 'balance', 'other'))
);
--> statement-breakpoint
CREATE TABLE "clinic"."history_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"number" integer NOT NULL,
	"day" date NOT NULL,
	"client_id" uuid,
	"total" bigint NOT NULL,
	"payment" text,
	"imported_by" uuid NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clinic"."history_hours" ADD CONSTRAINT "history_hours_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."history_hours" ADD CONSTRAINT "history_hours_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."history_lines" ADD CONSTRAINT "history_lines_ticket_id_history_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "clinic"."history_tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."history_tickets" ADD CONSTRAINT "history_tickets_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."history_tickets" ADD CONSTRAINT "history_tickets_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "clinic"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."history_tickets" ADD CONSTRAINT "history_tickets_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_history_hours_number_idx" ON "clinic"."history_hours" USING btree ("branch_id","number");--> statement-breakpoint
CREATE INDEX "clinic_history_hours_day_idx" ON "clinic"."history_hours" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_history_lines_position_idx" ON "clinic"."history_lines" USING btree ("ticket_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_history_tickets_number_idx" ON "clinic"."history_tickets" USING btree ("branch_id","number");--> statement-breakpoint
CREATE INDEX "clinic_history_tickets_client_idx" ON "clinic"."history_tickets" USING btree ("client_id","day");--> statement-breakpoint
CREATE INDEX "clinic_history_tickets_day_idx" ON "clinic"."history_tickets" USING btree ("day");