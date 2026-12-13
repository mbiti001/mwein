<?php
require_once __DIR__.'/common.php';

// Website privacy notice: enquiries are deleted no later than 12 months after they are resolved.
// "Resolved" means status closed or spam; the clock runs from the enquiry's latest activity
// (status change, reply or note), or from when it was received if there was none.
const ENQUIRY_RETENTION_DAYS = 365;

function retention_tables(): void {
    db()->exec('CREATE TABLE IF NOT EXISTS retention_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
}

// Deletes resolved enquiries past the retention period, with their activity and notification rows.
// Returns the number of enquiries deleted.
function purge_resolved_enquiries(?int $now = null): int {
    $now ??= time();
    $cutoff = gmdate('Y-m-d\TH:i:s\Z', $now - ENQUIRY_RETENTION_DAYS * 86400);
    db()->exec('CREATE TABLE IF NOT EXISTS notifications (message_id INTEGER PRIMARY KEY, state TEXT NOT NULL, updated_at TEXT NOT NULL)');
    db()->exec('BEGIN IMMEDIATE');
    try {
        db()->exec('CREATE TEMP TABLE IF NOT EXISTS expired_enquiries(id INTEGER PRIMARY KEY)');
        db()->exec('DELETE FROM expired_enquiries');
        run("INSERT INTO expired_enquiries(id)
             SELECT m.id FROM messages m
             WHERE m.status IN ('closed','spam')
               AND julianday(COALESCE((SELECT MAX(a.created_at) FROM activity a WHERE a.message_id=m.id), m.created_at)) < julianday(?)", [$cutoff]);
        $count = (int)scalar(run('SELECT COUNT(*) FROM expired_enquiries'));
        if ($count > 0) {
            db()->exec('DELETE FROM activity WHERE message_id IN (SELECT id FROM expired_enquiries)');
            db()->exec('DELETE FROM notifications WHERE message_id IN (SELECT id FROM expired_enquiries)');
            db()->exec('DELETE FROM messages WHERE id IN (SELECT id FROM expired_enquiries)');
        }
        db()->exec('DELETE FROM expired_enquiries');
        db()->exec('COMMIT');
        return $count;
    } catch (Throwable $e) { db()->exec('ROLLBACK'); throw $e; }
}

// Runs the purge at most once per calendar day (Kenya time). Safe to call on every admin page load.
function run_daily_retention(): void {
    retention_tables();
    $today = date('Y-m-d');
    if (scalar(run("SELECT value FROM retention_meta WHERE key='enquiries_last_run'")) === $today) return;
    $deleted = purge_resolved_enquiries();
    run("INSERT INTO retention_meta(key,value) VALUES('enquiries_last_run',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [$today]);
    run("INSERT INTO retention_meta(key,value) VALUES('enquiries_last_deleted',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [(string)$deleted]);
}
