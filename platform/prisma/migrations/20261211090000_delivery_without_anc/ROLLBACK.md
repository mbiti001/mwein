# Rollback: 20261211090000_delivery_without_anc

Additive, but deliveries recorded without ANC have no EDD, gravida or parity, so the NOT NULL
constraints cannot be restored while they exist. Removing them deletes clinical records: do it only
with explicit approval, after exporting them to the approved retention store.

1. `SELECT count(*) FROM "PregnancyEpisode" WHERE "source" = 'DELIVERY_RECORD';` If not 0, stop and
   obtain approval. Their newborn links and postnatal contacts (`PregnancyNewborn`, `PncContact`
   rows pointing at them) must be exported and handled under the same decision, because the
   tables' triggers refuse deletion.
2. `DROP TRIGGER "AncContact_check_episode" ON "AncContact";` `DROP FUNCTION "AncContact_check_episode"();`
3. `DROP INDEX "PregnancyEpisode_one_delivery_per_day_key";`
4. `ALTER TABLE "PregnancyEpisode" DROP CONSTRAINT "PregnancyEpisode_source_check";`
5. With no DELIVERY_RECORD rows left: `ALTER TABLE "PregnancyEpisode" ALTER COLUMN "estimatedDeliveryDate" SET NOT NULL, ALTER COLUMN "gravida" SET NOT NULL, ALTER COLUMN "para" SET NOT NULL;` then `DROP COLUMN "source"`.
6. Remove the `_prisma_migrations` row and deploy the previous release.
