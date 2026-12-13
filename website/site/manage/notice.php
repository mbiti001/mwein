<?php
require dirname(__DIR__).'/api/site-notice.php'; require_admin(); $error='';
if ($_SERVER['REQUEST_METHOD']==='POST') {
    require_post(); check_csrf();
    if (limited('site-notice',30,900)) { http_response_code(429); $error='Too many changes. Try again in 15 minutes.'; }
    else try {
        if (post('action')==='clear') { site_notice_clear(); redirect('/manage/notice.php?saved=cleared'); }
        site_notice_save(post('text'), post('until')); redirect('/manage/notice.php?saved=shown');
    } catch (InvalidArgumentException $e) { http_response_code(422); $error=$e->getMessage(); }
}
$saved=site_notice_saved(); $live=site_notice_live();
$text=$_SERVER['REQUEST_METHOD']==='POST' ? post('text') : $saved['text'];
$until=$_SERVER['REQUEST_METHOD']==='POST' ? post('until') : $saved['until'];
layout_start('Website notice'); ?>
<section class="admin-section"><p class="eyebrow">WEBSITE NOTICE</p><h1>Notice banner</h1>
<p>A short message shown in a bar at the top of every page of the website, for example holiday hours or a service that is paused. Visitors see changes within a minute or two.</p>
<?php if($error): ?><p class="error" role="alert"><?= h($error) ?></p><?php elseif(($_GET['saved']??'')==='shown'): ?><p class="notice" role="status">The notice is now on the website.</p><?php elseif(($_GET['saved']??'')==='cleared'): ?><p class="notice" role="status">The notice has been removed from the website.</p><?php endif ?>
<h2>On the website now</h2>
<?php if($live!==''): ?><div class="site-notice site-notice-preview"><p><?= h($live) ?></p></div><p><?= $saved['until']!=='' ? 'Shows until the end of '.h(date('l j F Y',strtotime($saved['until']))).', then disappears by itself.' : 'Shows until you remove it.' ?></p>
<form method="post" class="notice-clear"><?= csrf() ?><input type="hidden" name="action" value="clear"><button class="button secondary">Remove notice now</button></form>
<?php else: ?><p>No notice is showing.</p><?php endif ?>
<h2><?= $live!=='' ? 'Change the notice' : 'Show a notice' ?></h2>
<form method="post" class="enquiry-form"><?= csrf() ?><input type="hidden" name="action" value="show">
<label>Message (up to <?= SITE_NOTICE_MAX ?> characters)<textarea name="text" rows="3" maxlength="<?= SITE_NOTICE_MAX ?>" required placeholder="Example: Closed for the public holiday on Thursday 25 December. For emergencies call 0707 711 888."><?= h($text) ?></textarea></label>
<label>Show until (optional)<input type="date" name="until" min="<?= h(date('Y-m-d')) ?>" value="<?= h($until) ?>"></label>
<p class="small">Leave the date empty to keep the notice up until you remove it.</p>
<button class="button">Show on website</button></form></section>
<?php layout_end(); ?>
