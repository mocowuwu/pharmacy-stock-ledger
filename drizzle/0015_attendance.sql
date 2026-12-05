CREATE TYPE "public"."account_kind" AS ENUM('staff', 'attendee');--> statement-breakpoint
CREATE TYPE "public"."attendance_device_status" AS ENUM('pending', 'approved', 'rejected', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."attendance_flag_kind" AS ENUM('checkout_outside', 'outside_too_long', 'no_signal', 'mock_location', 'sent_late', 'no_checkout');--> statement-breakpoint
CREATE TYPE "public"."overtime_kind" AS ENUM('early', 'late', 'unscheduled');--> statement-breakpoint
CREATE TYPE "public"."overtime_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TABLE "attendance_clinics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"radius_m" integer DEFAULT 100 NOT NULL,
	"max_accuracy_m" integer DEFAULT 75 NOT NULL,
	"grace_minutes" integer DEFAULT 10 NOT NULL,
	"overtime_min_minutes" integer DEFAULT 15 NOT NULL,
	"outside_limit_minutes" integer DEFAULT 60 NOT NULL,
	"ping_minutes" integer DEFAULT 10 NOT NULL,
	"timezone" text NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_clinics_position_valid" CHECK ("attendance_clinics"."latitude" between -90 and 90 and "attendance_clinics"."longitude" between -180 and 180),
	CONSTRAINT "attendance_clinics_numbers_sane" CHECK ("attendance_clinics"."radius_m" between 20 and 5000
        and "attendance_clinics"."max_accuracy_m" between 10 and 1000
        and "attendance_clinics"."grace_minutes" between 0 and 240
        and "attendance_clinics"."overtime_min_minutes" between 0 and 240
        and "attendance_clinics"."outside_limit_minutes" between 5 and 720
        and "attendance_clinics"."ping_minutes" between 2 and 60),
	CONSTRAINT "attendance_clinics_archive_is_attributed" CHECK (("attendance_clinics"."archived_at" is null) = ("attendance_clinics"."archived_by" is null))
);
--> statement-breakpoint
CREATE TABLE "attendance_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"install_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"model" text,
	"hardware_id" text,
	"code" text NOT NULL,
	"token_hash" text NOT NULL,
	"status" "attendance_device_status" DEFAULT 'pending' NOT NULL,
	"app_version" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"decision_note" text,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_devices_decision_is_attributed" CHECK (("attendance_devices"."status" = 'pending') = ("attendance_devices"."decided_at" is null) and ("attendance_devices"."decided_at" is null) = ("attendance_devices"."decided_by" is null)),
	CONSTRAINT "attendance_devices_revocation_is_attributed" CHECK (("attendance_devices"."status" = 'revoked') = ("attendance_devices"."revoked_at" is not null) and ("attendance_devices"."revoked_at" is null) = ("attendance_devices"."revoked_by" is null))
);
--> statement-breakpoint
CREATE TABLE "attendance_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid,
	"user_id" uuid NOT NULL,
	"kind" "attendance_flag_kind" NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" uuid,
	"review_note" text,
	CONSTRAINT "attendance_flags_review_is_explained" CHECK (("attendance_flags"."reviewed_at" is null) = ("attendance_flags"."reviewed_by" is null)
        and ("attendance_flags"."reviewed_at" is null or length(trim(coalesce("attendance_flags"."review_note", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "attendance_overtime" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"kind" "overtime_kind" NOT NULL,
	"reason" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"status" "overtime_status" DEFAULT 'pending' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"decision_note" text,
	CONSTRAINT "attendance_overtime_reason" CHECK (length(trim("attendance_overtime"."reason")) > 0),
	CONSTRAINT "attendance_overtime_window" CHECK ("attendance_overtime"."ends_at" is null or "attendance_overtime"."ends_at" >= "attendance_overtime"."starts_at"),
	CONSTRAINT "attendance_overtime_decision_is_attributed" CHECK (("attendance_overtime"."status" = 'pending') = ("attendance_overtime"."decided_at" is null) and ("attendance_overtime"."decided_at" is null) = ("attendance_overtime"."decided_by" is null))
);
--> statement-breakpoint
CREATE TABLE "attendance_pings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"accuracy_m" double precision NOT NULL,
	"distance_m" double precision NOT NULL,
	"inside" boolean NOT NULL,
	"mock" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid NOT NULL,
	"grace_minutes" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid,
	"user_id" uuid,
	"weekday" smallint NOT NULL,
	"is_off" boolean DEFAULT false NOT NULL,
	"start_minute" smallint,
	"end_minute" smallint,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_schedules_one_owner" CHECK (("attendance_schedules"."clinic_id" is null) <> ("attendance_schedules"."user_id" is null)),
	CONSTRAINT "attendance_schedules_weekday" CHECK ("attendance_schedules"."weekday" between 1 and 7),
	CONSTRAINT "attendance_schedules_times" CHECK ("attendance_schedules"."is_off" or (
        "attendance_schedules"."start_minute" between 0 and 1439 and "attendance_schedules"."end_minute" between 0 and 1439
      ))
);
--> statement-breakpoint
CREATE TABLE "attendance_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"clinic_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"planned_start" timestamp with time zone,
	"planned_end" timestamp with time zone,
	"grace_minutes" integer NOT NULL,
	"late_minutes" integer DEFAULT 0 NOT NULL,
	"check_in_client_id" uuid NOT NULL,
	"check_out_client_id" uuid,
	"check_in_at" timestamp with time zone NOT NULL,
	"check_in_lat" double precision NOT NULL,
	"check_in_lng" double precision NOT NULL,
	"check_in_accuracy_m" double precision NOT NULL,
	"check_in_distance_m" double precision NOT NULL,
	"check_out_at" timestamp with time zone,
	"check_out_lat" double precision,
	"check_out_lng" double precision,
	"check_out_accuracy_m" double precision,
	"check_out_distance_m" double precision,
	"check_out_inside" boolean,
	"check_out_automatic" boolean DEFAULT false NOT NULL,
	"last_contact_at" timestamp with time zone NOT NULL,
	"last_inside_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_sessions_shift_whole" CHECK (("attendance_sessions"."planned_start" is null) = ("attendance_sessions"."planned_end" is null)),
	CONSTRAINT "attendance_sessions_out_after_in" CHECK ("attendance_sessions"."check_out_at" is null or "attendance_sessions"."check_out_at" >= "attendance_sessions"."check_in_at"),
	CONSTRAINT "attendance_sessions_checkout_whole" CHECK (("attendance_sessions"."check_out_at" is null) or "attendance_sessions"."check_out_automatic" or (
        "attendance_sessions"."check_out_lat" is not null and "attendance_sessions"."check_out_lng" is not null
        and "attendance_sessions"."check_out_accuracy_m" is not null and "attendance_sessions"."check_out_distance_m" is not null
        and "attendance_sessions"."check_out_inside" is not null
      ))
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "kind" "account_kind" DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_clinics" ADD CONSTRAINT "attendance_clinics_archived_by_users_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_clinics" ADD CONSTRAINT "attendance_clinics_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_overtime" ADD CONSTRAINT "attendance_overtime_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_overtime" ADD CONSTRAINT "attendance_overtime_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_overtime" ADD CONSTRAINT "attendance_overtime_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_pings" ADD CONSTRAINT "attendance_pings_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_pings" ADD CONSTRAINT "attendance_pings_device_id_attendance_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."attendance_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_profiles" ADD CONSTRAINT "attendance_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_profiles" ADD CONSTRAINT "attendance_profiles_clinic_id_attendance_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."attendance_clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_profiles" ADD CONSTRAINT "attendance_profiles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_schedules" ADD CONSTRAINT "attendance_schedules_clinic_id_attendance_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."attendance_clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_schedules" ADD CONSTRAINT "attendance_schedules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_schedules" ADD CONSTRAINT "attendance_schedules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_clinic_id_attendance_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."attendance_clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_device_id_attendance_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."attendance_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_clinics_name_idx" ON "attendance_clinics" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_devices_code_idx" ON "attendance_devices" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_devices_token_idx" ON "attendance_devices" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_devices_one_phone_per_person" ON "attendance_devices" USING btree ("user_id") WHERE "attendance_devices"."status" = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_devices_one_person_per_phone" ON "attendance_devices" USING btree ("hardware_id") WHERE "attendance_devices"."status" = 'approved' and "attendance_devices"."hardware_id" is not null;--> statement-breakpoint
CREATE INDEX "attendance_devices_pending_idx" ON "attendance_devices" USING btree ("requested_at") WHERE "attendance_devices"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_flags_once" ON "attendance_flags" USING btree ("session_id","kind","starts_at");--> statement-breakpoint
CREATE INDEX "attendance_flags_open_idx" ON "attendance_flags" USING btree ("created_at") WHERE "attendance_flags"."reviewed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_overtime_one_per_kind" ON "attendance_overtime" USING btree ("session_id","kind");--> statement-breakpoint
CREATE INDEX "attendance_overtime_pending_idx" ON "attendance_overtime" USING btree ("requested_at") WHERE "attendance_overtime"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "attendance_pings_session_idx" ON "attendance_pings" USING btree ("session_id","taken_at");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_schedules_clinic_day_idx" ON "attendance_schedules" USING btree ("clinic_id","weekday") WHERE "attendance_schedules"."user_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_schedules_user_day_idx" ON "attendance_schedules" USING btree ("user_id","weekday") WHERE "attendance_schedules"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_one_open" ON "attendance_sessions" USING btree ("user_id") WHERE "attendance_sessions"."check_out_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_in_client_idx" ON "attendance_sessions" USING btree ("check_in_client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_out_client_idx" ON "attendance_sessions" USING btree ("check_out_client_id");--> statement-breakpoint
CREATE INDEX "attendance_sessions_day_idx" ON "attendance_sessions" USING btree ("work_date","clinic_id");--> statement-breakpoint
CREATE INDEX "attendance_sessions_user_day_idx" ON "attendance_sessions" USING btree ("user_id","work_date");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_owner_is_staff" CHECK (not "users"."is_owner" or "users"."kind" = 'staff');