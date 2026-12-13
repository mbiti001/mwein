<?php
// A short notice the clinic can show at the top of every public page (holiday hours, a service pause).
require_once __DIR__.'/common.php';
const SITE_NOTICE_MAX = 160;
function site_notice_table(): void {
    db()->exec("CREATE TABLE IF NOT EXISTS site_notice(id INTEGER PRIMARY KEY CHECK(id=1),text TEXT NOT NULL DEFAULT '',until TEXT NOT NULL DEFAULT '',updated INTEGER NOT NULL DEFAULT 0)");
}
function site_notice_saved(): array {
    site_notice_table();
    return rows(run('SELECT text,until,updated FROM site_notice WHERE id=1'))[0] ?? ['text'=>'','until'=>'','updated'=>0];
}
// The notice shows through the end of its "until" day, Kenya time; an empty date means until removed.
function site_notice_live(): string {
    $n = site_notice_saved();
    if ($n['text'] === '') return '';
    if ($n['until'] !== '' && date('Y-m-d') > $n['until']) return '';
    return $n['text'];
}
function site_notice_save(string $text, string $until): void {
    $text = preg_replace('/\s+/u', ' ', trim($text));
    if ($text === '' || mb_strlen($text) > SITE_NOTICE_MAX) throw new InvalidArgumentException('Write a notice of 1 to '.SITE_NOTICE_MAX.' characters.');
    if ($until !== '') {
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $until);
        if (!$date || $date->format('Y-m-d') !== $until) throw new InvalidArgumentException('Choose a valid end date, or leave it empty.');
        if ($until < date('Y-m-d')) throw new InvalidArgumentException('The end date has already passed.');
    }
    site_notice_table();
    run('INSERT INTO site_notice(id,text,until,updated) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text,until=excluded.until,updated=excluded.updated', [$text, $until, time()]);
}
function site_notice_clear(): void {
    site_notice_table();
    run("INSERT INTO site_notice(id,text,until,updated) VALUES(1,'','',?) ON CONFLICT(id) DO UPDATE SET text='',until='',updated=excluded.updated", [time()]);
}
if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: public, max-age=60');
    $text = site_notice_live();
    echo json_encode($text === '' ? new stdClass() : ['text' => $text]);
}
