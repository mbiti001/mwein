# Rollback: 20261210090000_delivery_pnc_linkage

Additive. Rolling back removes mother–baby delivery links and postnatal contact links. Do it only
with approval and only before real postnatal records exist.

1. `SELECT count(*) FROM "PregnancyNewborn";` and `SELECT count(*) FROM "PncContact";` must be 0.
   Also check `SELECT count(*) FROM "PregnancyEpisode" WHERE "deliveryMode" IS NOT NULL;`. If any
   is not 0, stop: export the rows to the approved retention store and record the decision first.
   The `MOTHER_OF` patient relationships created by newborn linking are kept; they are ordinary
   relationship rows.
2. `DROP TABLE "PncContact";` `DROP TABLE "PregnancyNewborn";`
3. `DROP FUNCTION "PncContact_check_link"();` `DROP FUNCTION "PregnancyNewborn_check_link"();`
4. `ALTER TABLE "PregnancyEpisode" DROP CONSTRAINT "PregnancyEpisode_delivery_check";` then drop the
   columns `deliveryMode`, `deliveryPlace`, `liveBirths`, `stillbirths`. The closed-pregnancy trigger
   refuses updates, so dropping columns is the only change; it needs no row update.
5. Remove the `_prisma_migrations` row and deploy the previous release.
