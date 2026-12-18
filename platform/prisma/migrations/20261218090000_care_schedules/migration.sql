-- Care schedules (ANC contacts, postnatal contacts, immunization). Additive. See ROLLBACK.md.
--
-- A schedule is versioned per facility and kind. Drafts are editable; nothing in the system uses a
-- schedule until a clinical-safety administrator switches it on (ACTIVE) with an approval note.
-- An active or retired version is frozen: to change it, copy it into a new draft.

CREATE TABLE "CareSchedule" (
  "id" UUID NOT NULL,
  "facilityId" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "title" TEXT NOT NULL,
  "sourceNote" TEXT NOT NULL,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "activatedById" UUID,
  "activatedAt" TIMESTAMP(3),
  "approvalNote" TEXT,
  "retiredAt" TIMESTAMP(3),
  CONSTRAINT "CareSchedule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CareSchedule_kind_check" CHECK ("kind" IN ('ANC', 'PNC', 'IMMUNIZATION')),
  CONSTRAINT "CareSchedule_version_check" CHECK ("version" >= 1),
  -- Explicit IS [NOT] NULL tests: a NULL inside IN (...) would let the check pass.
  CONSTRAINT "CareSchedule_status_check" CHECK (
    ("status" = 'DRAFT' AND "activatedById" IS NULL AND "activatedAt" IS NULL AND "approvalNote" IS NULL AND "retiredAt" IS NULL)
    OR ("status" = 'ACTIVE' AND "activatedById" IS NOT NULL AND "activatedAt" IS NOT NULL AND "approvalNote" IS NOT NULL
        AND length(btrim("approvalNote")) >= 10 AND "retiredAt" IS NULL)
    OR ("status" = 'RETIRED' AND "activatedById" IS NOT NULL AND "activatedAt" IS NOT NULL AND "approvalNote" IS NOT NULL
        AND "retiredAt" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "CareSchedule_facilityId_kind_version_key" ON "CareSchedule"("facilityId", "kind", "version");
CREATE UNIQUE INDEX "CareSchedule_one_active_key" ON "CareSchedule"("facilityId", "kind") WHERE "status" = 'ACTIVE';
ALTER TABLE "CareSchedule" ADD CONSTRAINT "CareSchedule_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CareSchedule" ADD CONSTRAINT "CareSchedule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CareSchedule" ADD CONSTRAINT "CareSchedule_activatedById_fkey" FOREIGN KEY ("activatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- dueDay and the window count days from the schedule's anchor: gestational age (ANC), the delivery
-- date (PNC) or the date of birth (IMMUNIZATION).
CREATE TABLE "CareScheduleItem" (
  "id" UUID NOT NULL,
  "scheduleId" UUID NOT NULL,
  "sortOrder" INTEGER NOT NULL,
  "label" TEXT NOT NULL,
  "dueDay" INTEGER NOT NULL,
  "windowStartDay" INTEGER NOT NULL,
  "windowEndDay" INTEGER NOT NULL,
  "vaccineCode" TEXT,
  "vaccineName" TEXT,
  "doseNumber" INTEGER,
  "route" TEXT,
  "site" TEXT,
  "optional" BOOLEAN NOT NULL DEFAULT false,
  "note" TEXT,
  CONSTRAINT "CareScheduleItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CareScheduleItem_window_check" CHECK ("windowStartDay" >= 0 AND "windowStartDay" <= "dueDay" AND "dueDay" <= "windowEndDay" AND "windowEndDay" <= 7300),
  CONSTRAINT "CareScheduleItem_dose_check" CHECK (
    ("vaccineCode" IS NULL AND "vaccineName" IS NULL AND "doseNumber" IS NULL)
    OR ("vaccineCode" IS NOT NULL AND "vaccineName" IS NOT NULL AND "doseNumber" IS NOT NULL AND "doseNumber" >= 0 AND "doseNumber" <= 20)
  )
);
CREATE UNIQUE INDEX "CareScheduleItem_scheduleId_sortOrder_key" ON "CareScheduleItem"("scheduleId", "sortOrder");
CREATE UNIQUE INDEX "CareScheduleItem_scheduleId_dose_key" ON "CareScheduleItem"("scheduleId", "vaccineCode", "doseNumber") WHERE "vaccineCode" IS NOT NULL;
ALTER TABLE "CareScheduleItem" ADD CONSTRAINT "CareScheduleItem_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "CareSchedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Status moves only forward (DRAFT -> ACTIVE -> RETIRED); identity never changes; an active or
-- retired version is frozen apart from retiring it; only drafts can be deleted.
CREATE FUNCTION "CareSchedule_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'An active or retired care schedule cannot be deleted' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."facilityId" <> OLD."facilityId" OR NEW."kind" <> OLD."kind" OR NEW."version" <> OLD."version" OR NEW."createdById" <> OLD."createdById" THEN
    RAISE EXCEPTION 'A care schedule''s facility, kind, version and author cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'DRAFT' THEN
    IF NEW."status" NOT IN ('DRAFT', 'ACTIVE') THEN
      RAISE EXCEPTION 'A draft care schedule can only be switched on' USING ERRCODE = 'P0001';
    END IF;
  ELSIF OLD."status" = 'ACTIVE' THEN
    IF NEW."status" <> 'RETIRED' OR NEW."title" <> OLD."title" OR NEW."sourceNote" <> OLD."sourceNote"
       OR NEW."activatedById" <> OLD."activatedById" OR NEW."activatedAt" <> OLD."activatedAt" OR NEW."approvalNote" <> OLD."approvalNote" THEN
      RAISE EXCEPTION 'An active care schedule is frozen; it can only be retired' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    RAISE EXCEPTION 'A retired care schedule cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CareSchedule_guard" BEFORE UPDATE OR DELETE ON "CareSchedule"
  FOR EACH ROW EXECUTE FUNCTION "CareSchedule_guard"();

CREATE FUNCTION "CareSchedule_insert_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'A care schedule starts as a draft' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CareSchedule_insert_guard" BEFORE INSERT ON "CareSchedule"
  FOR EACH ROW EXECUTE FUNCTION "CareSchedule_insert_guard"();

-- Items change only while their schedule is a draft. Immunization rows name a vaccine dose;
-- ANC and PNC rows do not.
CREATE FUNCTION "CareScheduleItem_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent RECORD;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT "status" INTO parent FROM "CareSchedule" WHERE "id" = OLD."scheduleId";
    IF FOUND AND parent."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Items of an active or retired care schedule cannot change' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  END IF;
  SELECT "status", "kind" INTO parent FROM "CareSchedule" WHERE "id" = NEW."scheduleId";
  IF parent."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'Items of an active or retired care schedule cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF (parent."kind" = 'IMMUNIZATION') <> (NEW."vaccineCode" IS NOT NULL) THEN
    RAISE EXCEPTION 'Only immunization schedule rows name a vaccine dose' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CareScheduleItem_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CareScheduleItem"
  FOR EACH ROW EXECUTE FUNCTION "CareScheduleItem_guard"();
