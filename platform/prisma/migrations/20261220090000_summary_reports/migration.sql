-- Monthly MOH summary forms (MOH 711, MOH 717): one revision chain per facility, form and month.
-- Drafts are edited; a different person approves; an approved revision is frozen and corrected
-- only by a new revision that points to it.

CREATE TABLE "SummaryReport" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "formCode" TEXT NOT NULL,
    "formVersion" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "previousId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "payload" JSONB NOT NULL,
    "emrSnapshot" JSONB NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "preparedById" UUID NOT NULL,
    "contributorIds" UUID[] NOT NULL,
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "correctionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SummaryReport_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SummaryReport_form_check" CHECK ("formCode" IN ('MOH711', 'MOH717')),
    CONSTRAINT "SummaryReport_month_check" CHECK ("month" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "SummaryReport_status_check" CHECK ("status" IN ('DRAFT', 'IN_REVIEW', 'APPROVED')),
    CONSTRAINT "SummaryReport_positive_versions" CHECK ("version" > 0 AND "revision" > 0),
    CONSTRAINT "SummaryReport_payload_object" CHECK (jsonb_typeof("payload") = 'object' AND jsonb_typeof("emrSnapshot") = 'object'),
    CONSTRAINT "SummaryReport_contributors" CHECK (cardinality("contributorIds") > 0 AND "preparedById" = ANY("contributorIds")),
    CONSTRAINT "SummaryReport_approval_evidence" CHECK (
      "status" <> 'APPROVED' OR (
        "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "reviewNote" IS NOT NULL
        AND length(btrim("reviewNote")) >= 3 AND NOT ("reviewedById" = ANY("contributorIds"))
      )
    ),
    CONSTRAINT "SummaryReport_correction_chain" CHECK (
      ("revision" = 1 AND "previousId" IS NULL AND "correctionReason" IS NULL)
      OR ("revision" > 1 AND "previousId" IS NOT NULL AND "correctionReason" IS NOT NULL AND length(btrim("correctionReason")) >= 10)
    )
);

CREATE UNIQUE INDEX "SummaryReport_previousId_key" ON "SummaryReport"("previousId");
CREATE UNIQUE INDEX "SummaryReport_facilityId_formCode_month_revision_key" ON "SummaryReport"("facilityId", "formCode", "month", "revision");
CREATE INDEX "SummaryReport_facilityId_formCode_month_idx" ON "SummaryReport"("facilityId", "formCode", "month");

ALTER TABLE "SummaryReport" ADD CONSTRAINT "SummaryReport_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SummaryReport" ADD CONSTRAINT "SummaryReport_preparedById_fkey" FOREIGN KEY ("preparedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SummaryReport" ADD CONSTRAINT "SummaryReport_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SummaryReport" ADD CONSTRAINT "SummaryReport_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES "SummaryReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Insert only as a draft; a correction must follow the approved revision just before it, for the
-- same facility, form and month. Status moves DRAFT -> IN_REVIEW -> DRAFT | APPROVED only.
-- Approved revisions and identity columns never change; nothing is deleted.
CREATE FUNCTION "SummaryReport_guard"() RETURNS trigger AS $$
DECLARE
  previous_row "SummaryReport"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Summary reports are never deleted; correct an approved report with a new revision';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'A summary report starts as a draft';
    END IF;
    IF NEW."previousId" IS NOT NULL THEN
      SELECT * INTO previous_row FROM "SummaryReport" WHERE "id" = NEW."previousId";
      IF previous_row."status" IS DISTINCT FROM 'APPROVED'
        OR previous_row."facilityId" <> NEW."facilityId" OR previous_row."formCode" <> NEW."formCode"
        OR previous_row."month" <> NEW."month" OR previous_row."revision" + 1 <> NEW."revision" THEN
        RAISE EXCEPTION 'A correction must follow the approved revision of the same report';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" = 'APPROVED' THEN
    RAISE EXCEPTION 'An approved summary report is frozen; create a correction revision';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."facilityId" <> OLD."facilityId" OR NEW."formCode" <> OLD."formCode"
    OR NEW."formVersion" <> OLD."formVersion" OR NEW."month" <> OLD."month" OR NEW."revision" <> OLD."revision"
    OR NEW."previousId" IS DISTINCT FROM OLD."previousId" OR NEW."preparedById" <> OLD."preparedById"
    OR NEW."correctionReason" IS DISTINCT FROM OLD."correctionReason" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'The identity of a summary report cannot change';
  END IF;
  IF NOT (
    (OLD."status" = 'DRAFT' AND NEW."status" IN ('DRAFT', 'IN_REVIEW'))
    OR (OLD."status" = 'IN_REVIEW' AND NEW."status" IN ('DRAFT', 'APPROVED'))
  ) THEN
    RAISE EXCEPTION 'Summary report status cannot move from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" = 'IN_REVIEW' AND (NEW."payload" <> OLD."payload" OR NEW."emrSnapshot" <> OLD."emrSnapshot" OR NEW."payloadHash" <> OLD."payloadHash") THEN
    RAISE EXCEPTION 'A report waiting for review cannot be edited; return it to draft first';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SummaryReport_guard" BEFORE INSERT OR UPDATE OR DELETE ON "SummaryReport"
FOR EACH ROW EXECUTE FUNCTION "SummaryReport_guard"();
