CREATE TABLE "clinic"."calendar_events" (
	"calendar_id" text NOT NULL,
	"key" text NOT NULL,
	"ticket_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "clinic_calendar_events_pk" PRIMARY KEY("calendar_id","key")
);
--> statement-breakpoint
CREATE TABLE "clinic"."calendar_staff" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"calendar_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic"."calendar_sync" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"robot_email" text,
	"robot_key" text,
	"master_calendar_id" text,
	"show_services" boolean DEFAULT false NOT NULL,
	"last_run_at" timestamp with time zone,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clinic"."calendar_staff" ADD CONSTRAINT "calendar_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic"."calendar_sync" ADD CONSTRAINT "calendar_sync_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;