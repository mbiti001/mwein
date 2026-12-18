-- Register export layouts (MOH 405 ANC register, postnatal register). Additive. See ROLLBACK.md.
--
-- The official column lists could not be verified when this was built, so each layout ships as a
-- draft laid out as the register normally appears. A reviewer (reports.review) compares it with the
-- printed register in use and verifies it (ACTIVE) with a note. Until then every export is marked
-- "Draft layout - not for submission". A verified or retired layout is frozen: copy it to change it.

CREATE TABLE "RegisterLayout" (
  "id" UUID NOT NULL,
  "facilityId" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "title" TEXT NOT NULL,
  "sourceNote" TEXT NOT NULL,
  "columns" JSONB NOT NULL,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "verifiedById" UUID,
  "verifiedAt" TIMESTAMP(3),
  "verificationNote" TEXT,
  "retiredAt" TIMESTAMP(3),
  CONSTRAINT "RegisterLayout_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RegisterLayout_kind_check" CHECK ("kind" IN ('ANC_MOH405', 'PNC_REGISTER')),
  CONSTRAINT "RegisterLayout_version_check" CHECK ("version" >= 1),
  CONSTRAINT "RegisterLayout_columns_check" CHECK (jsonb_typeof("columns") = 'array' AND jsonb_array_length("columns") BETWEEN 1 AND 80),
  -- Explicit IS [NOT] NULL tests: a NULL inside IN (...) would let the check pass.
  CONSTRAINT "RegisterLayout_status_check" CHECK (
    ("status" = 'DRAFT' AND "verifiedById" IS NULL AND "verifiedAt" IS NULL AND "verificationNote" IS NULL AND "retiredAt" IS NULL)
    OR ("status" = 'ACTIVE' AND "verifiedById" IS NOT NULL AND "verifiedAt" IS NOT NULL AND "verificationNote" IS NOT NULL
        AND length(btrim("verificationNote")) >= 10 AND "retiredAt" IS NULL)
    OR ("status" = 'RETIRED' AND "verifiedById" IS NOT NULL AND "verifiedAt" IS NOT NULL AND "verificationNote" IS NOT NULL
        AND "retiredAt" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "RegisterLayout_facilityId_kind_version_key" ON "RegisterLayout"("facilityId", "kind", "version");
CREATE UNIQUE INDEX "RegisterLayout_one_active_key" ON "RegisterLayout"("facilityId", "kind") WHERE "status" = 'ACTIVE';
ALTER TABLE "RegisterLayout" ADD CONSTRAINT "RegisterLayout_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegisterLayout" ADD CONSTRAINT "RegisterLayout_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegisterLayout" ADD CONSTRAINT "RegisterLayout_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Inserted only as a draft; status moves only forward; identity never changes; a verified layout
-- can only be retired; a retired one never changes; only drafts can be deleted.
CREATE FUNCTION "RegisterLayout_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'A register layout starts as a draft' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'A verified or retired register layout cannot be deleted' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."facilityId" <> OLD."facilityId" OR NEW."kind" <> OLD."kind" OR NEW."version" <> OLD."version" OR NEW."createdById" <> OLD."createdById" THEN
    RAISE EXCEPTION 'A register layout''s facility, kind, version and author cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'DRAFT' THEN
    IF NEW."status" NOT IN ('DRAFT', 'ACTIVE') THEN
      RAISE EXCEPTION 'A draft register layout can only be verified' USING ERRCODE = 'P0001';
    END IF;
  ELSIF OLD."status" = 'ACTIVE' THEN
    IF NEW."status" <> 'RETIRED' OR NEW."title" <> OLD."title" OR NEW."sourceNote" <> OLD."sourceNote" OR NEW."columns" <> OLD."columns"
       OR NEW."verifiedById" <> OLD."verifiedById" OR NEW."verifiedAt" <> OLD."verifiedAt" OR NEW."verificationNote" <> OLD."verificationNote" THEN
      RAISE EXCEPTION 'A verified register layout is frozen; it can only be retired' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    RAISE EXCEPTION 'A retired register layout cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "RegisterLayout_guard" BEFORE INSERT OR UPDATE OR DELETE ON "RegisterLayout"
  FOR EACH ROW EXECUTE FUNCTION "RegisterLayout_guard"();
