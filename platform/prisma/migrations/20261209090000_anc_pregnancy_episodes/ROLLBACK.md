# Rollback: 20261209090000_anc_pregnancy_episodes

Additive. Rolling back deletes pregnancy registrations and contact links, so do it only with
approval and only before any real ANC assessment has been saved.

1. Confirm the tables hold no clinical records:
   `SELECT count(*) FROM "PregnancyEpisode";` must be 0. If not 0, stop: export the rows to the
   approved retention store first and record the decision.
2. `DROP TABLE "AncContact";` `DROP TABLE "PregnancyEpisode";`
3. `DROP FUNCTION "AncContact_immutable"();` `DROP FUNCTION "PregnancyEpisode_closed_is_final"();`
4. Remove the `_prisma_migrations` row for this migration and deploy the previous release.

ANC assessments themselves (`ServicePointRecord`) are untouched by this migration and remain.
