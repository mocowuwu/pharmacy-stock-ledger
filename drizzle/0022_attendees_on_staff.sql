-- Every attendance account is somebody on the staff list. Those made before this become staff here,
-- with the week they had as their clinic schedule. Left for a person to decide, on the locations
-- list: a name that a staff member without an account already has, and anyone working past midnight,
-- which the clinic's schedule cannot hold.
WITH "week" AS (
  SELECT DISTINCT ON (p."user_id", s."weekday") p."user_id", s."weekday", s."start_minute", s."end_minute", s."is_off"
  FROM "attendance_profiles" p
  JOIN "attendance_schedules" s ON s."user_id" = p."user_id" OR (s."clinic_id" = p."clinic_id" AND s."user_id" IS NULL)
  ORDER BY p."user_id", s."weekday", (s."user_id" IS NULL)
), "due" AS (
  SELECT p."user_id", u."full_name", u."status", p."created_by", coalesce(a."branch_id", '00000000-0000-4000-8000-000000000001') AS "branch_id"
  FROM "attendance_profiles" p
  JOIN "users" u ON u."id" = p."user_id" AND u."kind" = 'attendee'
  JOIN "attendance_clinics" a ON a."id" = p."clinic_id"
  WHERE p."employee_id" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "clinic"."employees" e WHERE e."user_id" = p."user_id"
      OR (lower(trim(e."display_name")) = lower(trim(u."full_name"))
        AND NOT EXISTS (SELECT 1 FROM "attendance_profiles" l WHERE l."employee_id" = e."user_id")))
    AND NOT EXISTS (SELECT 1 FROM "week" w WHERE w."user_id" = p."user_id" AND NOT w."is_off" AND w."end_minute" <= w."start_minute")
), "added" AS (
  INSERT INTO "clinic"."employees" ("user_id", "display_name", "branch_id", "active", "on_book", "on_site", "online_bookable", "created_by")
  SELECT "user_id", "full_name", "branch_id", "status" = 'active', false, false, false, "created_by" FROM "due"
  RETURNING "user_id"
), "hours" AS (
  INSERT INTO "clinic"."shifts" ("user_id", "weekday", "start_minute", "end_minute")
  SELECT w."user_id", w."weekday", w."start_minute", w."end_minute" FROM "week" w JOIN "added" USING ("user_id")
  WHERE NOT w."is_off" AND w."start_minute" IS NOT NULL AND w."end_minute" IS NOT NULL
)
UPDATE "attendance_profiles" p SET "employee_id" = p."user_id" FROM "added" WHERE p."user_id" = "added"."user_id";
