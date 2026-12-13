<?php
if (PHP_SAPI!=='cli') {http_response_code(404);exit;}
$public=$argv[1]??dirname(__DIR__).'/site';
require $public.'/api/backup.php';
require_once $public.'/api/retention.php';
try { run_daily_retention(); $result=backup_website(); echo 'Mwein backup verified: '.$result['snapshot'].PHP_EOL; }
catch(Throwable $e) {fwrite(STDERR,'Mwein backup failed: '.get_class($e).PHP_EOL);exit(1);}
