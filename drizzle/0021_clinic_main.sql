ALTER TABLE "attendance_clinics" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_profiles" ADD COLUMN "employee_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_clinics" ADD CONSTRAINT "attendance_clinics_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "clinic"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_profiles" ADD CONSTRAINT "attendance_profiles_employee_id_employees_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "clinic"."employees"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_clinics_branch_idx" ON "attendance_clinics" USING btree ("branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_profiles_employee_idx" ON "attendance_profiles" USING btree ("employee_id");--> statement-breakpoint
-- A check-in place and a location that carry the same name are the same place.
UPDATE "attendance_clinics" a SET "branch_id" = b."id"
FROM "clinic"."branches" b
WHERE a."archived_at" IS NULL AND b."archived_at" IS NULL
  AND lower(trim(a."name")) = lower(trim(coalesce(nullif(trim(b."name"), ''), (SELECT s."business_name" FROM "settings" s LIMIT 1))));--> statement-breakpoint
-- With one of each, there is nothing else it could be.
UPDATE "attendance_clinics" SET "branch_id" = (SELECT "id" FROM "clinic"."branches" WHERE "archived_at" IS NULL)
WHERE "archived_at" IS NULL AND "branch_id" IS NULL
  AND (SELECT count(*) FROM "attendance_clinics" WHERE "archived_at" IS NULL) = 1
  AND (SELECT count(*) FROM "clinic"."branches" WHERE "archived_at" IS NULL) = 1;--> statement-breakpoint
-- The clinic's cards could not be arranged before, so every arranged account had them all.
UPDATE "dashboard_layouts" d SET "widgets" = d."widgets" || (
  SELECT coalesce(jsonb_agg(k.key ORDER BY k.n), '[]'::jsonb)
  FROM unnest(ARRAY['clinic_productivity','clinic_sales','clinic_types','clinic_benchmarks','clinic_leaderboard','clinic_counts','clinic_retention','clinic_visits']) WITH ORDINALITY AS k(key, n)
  WHERE NOT d."widgets" ? k.key
)
WHERE d."widgets" IS NOT NULL;
--> statement-breakpoint
-- The clinic is the main screen from 2.0.0. A pharmacy already running gets it
-- switched on with the update; a new install has no settings row yet.
UPDATE "settings" SET "clinic_enabled" = true;
