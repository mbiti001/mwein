# Mwein public website

Source for https://mweinmedical.co.ke/, hosted with PHP on cPanel. This is separate from the HMIS application in `../platform/`.

## Current release

The public site includes service information, enquiries, blog publishing, moderated comments and visitor ratings. The animated homepage totals remain fixed at **6,255 registered patients** and **13,557 recorded encounters**, dated **27 September 2026**. Only confirmed records should change these totals; daily estimates must not be added. Visitor ratings are explicitly described as unverified visits.

## Layout

- `site/`: public document root, including assets and Apache rules.
- `tools/`: command-line setup, password reset and backup utilities. Keep these outside the public root.
- `tests/`: synthetic HTTP/database and image metadata tests.

## Runtime and configuration

The published site uses PHP 8.4 with SQLite3. Configuration, database, backups and uploaded media belong outside the public document root. `MWEIN_WEB_CONFIG` can specify the absolute private configuration path; otherwise the application uses `mwein-website-private/config.php` beside the document root. Never commit that configuration or production data.

For a new installation only, run `php tools/setup.php /absolute/private-directory https://your-domain.example admin@example.com`. The utility reads the password interactively and generates the secret. For an existing deployment, preserve its private configuration and data. Inspect `site/.htaccess` for domain-specific redirects before deploying to another domain.

## Testing

From the repository root:

```sh
node website/tools/build-assets.mjs   # regenerate fingerprinted CSS bundles and asset references
node website/tests/source_test.cjs
node website/tests/cookie_choices_test.cjs
node website/tests/interaction_states_test.cjs
node website/tests/deferred_content_test.cjs
PHP_BIN=/path/to/php python3 website/tests/backend_test.py
php website/tests/jpeg_metadata_test.php
php website/tests/admin_security_test.php
```

Run the asset build after editing HTML, PHP, CSS or JavaScript and commit the regenerated files; CI fails if they are stale. Preview locally with `php -S 127.0.0.1:8085 -t website/site`.

Backend tests create temporary data, credentials and a local HTTP server; they do not submit production feedback. The release passed 26 backend test groups, 185 internal-link/anchor checks and live mobile navigation, ratings and comment-form checks. The seven final HTML pages were verified byte-for-byte after publication on 27 September 2026.

## Deployment

Back up the public root and private data before replacing files. Publish the contents of `site/` to the public document root using the existing cPanel deployment process. Do not upload this repository or the `tools/` and `tests/` directories to the public root. Preserve hosting-specific settings and verify the public pages and administrator access afterwards.

This Git snapshot contains website source and approved public assets. Local release archives, private assets, correspondence and database backups are intentionally excluded. Blog content, uploaded media, messages and ratings are runtime data and require separate protected backups. Git does not replace those backups.

Cookie controls offer Accept all, Reject optional and Necessary only. Analytics starts only after consent. Choices last 90 days and can be changed through Cookie settings in the footer; browser privacy signals override analytics consent. The consent checks cover defaults, persistence, expiry, withdrawal and request ordering.

## Confirmed totals editor

Sign in at `/manage/` and choose **Confirmed care totals**. Enter patients registered, encounters recorded, the date covered by those records, and a private source/correction note. Confirm that the figures were checked, then publish. Corrections can increase or decrease totals. The private append-only history keeps the previous figures, reporting dates, save times, notes and admin account; a version check rejects stale saves.

The homepage reads only totals and the reporting date from `/api/care-summary.php`. No scheduled increments or estimates are used. If JavaScript or the endpoint is unavailable, it retains the explicitly dated 27 September 2026 snapshot in the HTML. Private history is included in existing SQLite backups. The initial production figures stay at 6,255 and 13,557 until an administrator publishes newly confirmed records.

See `UX-REVIEW-20260928.md` for the interaction audit, verified workflows and performance measurements. Shared interaction styles live in `assets/experience.css`; directional SVG icons are original Mwein assets in `assets/icons.svg`.

## Visual theme

The December 2026 redesign follows the clinic's own signage: blue `#1a4f96` with red `#c62839` reserved for calling the clinic. `assets/theme.css` is loaded last in both CSS bundles and carries the theme (Figtree type, self-hosted in `assets/fonts/` under the SIL Open Font License, pill buttons, the homepage hero card and the phone quick-action bar). Clinic photos live in `assets/photos/`; they are cropped, resized WebP files with camera metadata removed. Only publish photos of identifiable staff or patients with their consent.

## Administrator security

See [ADMIN-SECURITY.md](ADMIN-SECURITY.md) for private sessions, revocation, event history, authenticator setup, recovery and the live-source reconciliation. MFA is activated by the owner after confirming an authenticator code; deployment alone does not enable it.
