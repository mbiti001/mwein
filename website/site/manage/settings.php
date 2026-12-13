<?php
require dirname(__DIR__).'/api/mail.php'; require_admin(); $error='';
if($_SERVER['REQUEST_METHOD']==='POST') {
    require_post(); check_csrf();
    if(limited('change-password',8,900)) $error='Too many attempts. Try again in 15 minutes.';
    elseif(!password_verify(password_value('current'),config()['password_hash'])) $error='Your current password is incorrect.';
    elseif(strlen(password_value('password'))<16 || strlen(password_value('password'))>72 || password_value('password')!==password_value('confirmation')) $error='Use 16–72 bytes (plain letters, numbers and symbols recommended) and enter the same new password twice.';
    elseif(update_password(config()['password_hash'],password_value('password'))) { run('UPDATE password_resets SET used=1'); $_SESSION=[];session_regenerate_id(true);redirect('/manage/login.php?reset=complete'); }
    else $error='Your credentials changed. Sign in again.';
}
layout_start('Settings'); $security=admin_security_state(); $codesOn=$security['secret']!=='' || (int)$security['email_mfa']===1; ?>
<section class="admin-section"><p class="eyebrow">WEBSITE ADMIN</p><h1>Settings</h1><p>Administrator: <?= h(config()['admin_email']) ?>. Recovery emails and sign-in codes go to this address, so keep that mailbox secure.</p></section>
<section class="admin-section settings-card" id="sign-in-codes"><h2>Sign-in codes: <?= $codesOn ? 'on' : 'off' ?></h2><p><?= $codesOn ? ($security['secret']!=='' ? 'Each new sign-in needs your password and a code from your authenticator app.' : 'Each new sign-in needs your password and a six-digit code emailed to you.') : 'Each new sign-in needs only your password. Turn on sign-in codes so a stolen password is not enough.' ?></p><p><a class="button<?= $codesOn ? ' secondary' : '' ?>" href="/manage/security.php"><?= $codesOn ? 'Manage sign-in codes' : 'Turn on sign-in codes' ?></a></p></section>
<section class="admin-section settings-card" id="sessions"><h2>Signed-in devices &amp; security activity</h2><p>Sign out other devices and see recent sign-ins.</p><p><a class="button secondary" href="/manage/security.php#sessions">View devices &amp; activity</a></p></section>
<section class="admin-section settings-card" id="password"><h2>Change password</h2><?php if($error): ?><p class="error" role="alert"><?= h($error) ?></p><?php endif ?><form method="post" class="enquiry-form"><?= csrf() ?><label>Current password<input name="current" type="password" autocomplete="current-password" required></label><label>New password<input name="password" type="password" autocomplete="new-password" minlength="16" maxlength="72" required></label><label>Confirm new password<input name="confirmation" type="password" autocomplete="new-password" minlength="16" maxlength="72" required></label><button class="button">Change password</button></form><p>Use at least 16 characters. Changing your password signs you out everywhere.</p></section>
<?php layout_end(); ?>
