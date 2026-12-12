<?php
require dirname(__DIR__).'/api/common.php';session_open();
$state=admin_security_state();
$method=$_SESSION['pending_method']??'app';
if(!isset($_SESSION['pending_admin'],$_SESSION['pending_credential'],$_SESSION['pending_version']) ||
 time()-$_SESSION['pending_admin']>=($method==='email'?600:300) || admin_second_step()!==$method ||
 (int)$_SESSION['pending_version']!==(int)$state['version'] ||
 !hash_equals(hash('sha256',config()['password_hash']),$_SESSION['pending_credential'])) {
    $_SESSION=['csrf'=>bin2hex(random_bytes(32))];redirect('/manage/login.php');
}
$error='';$notice='';
if($_SERVER['REQUEST_METHOD']==='POST') {
    require_post();check_csrf();
    $network=limited('mfa',8,900);
    $account=!$network && limited('mfa-account',30,900,'website-admin');
    if($network||$account){admin_event('mfa_blocked');http_response_code(429);header('Retry-After: 900');$error='Too many attempts. Try again in 15 minutes.';}
    elseif($method==='email' && post('action')==='resend'){
        if(limited('mfa-email-send',3,900)){http_response_code(429);header('Retry-After: 900');$error='Too many codes sent. Wait 15 minutes, or use a recovery code.';}
        elseif(admin_email_code_send('login')){$_SESSION['email_failed']=false;$notice='A new code is on its way. Only the newest code works.';}
        else{$_SESSION['email_failed']=true;}
    }
    elseif($method==='email' ? (admin_email_code_check(post('code'),'login') || admin_recovery_check(post('code'))) : admin_mfa_check(post('code'))){admin_sign_in();redirect('/manage/');}
    else{admin_event('mfa_failed');http_response_code(401);$error='The code is incorrect, expired or already used.';}
}
layout_start('Two-step verification'); ?>
<section class="login-card"><p class="eyebrow">WEBSITE ADMINISTRATION</p><h1>Verify it’s you.</h1>
<?php if($method==='email'): ?><p>We emailed a six-digit code to the administrator address. Enter it below, or use one unused recovery code. Check your spam folder if it has not arrived.</p>
<?php else: ?><p>Enter the six-digit code from your authenticator app, or one unused recovery code.</p><?php endif ?>
<?php if($error): ?><p class="error" role="alert"><?= h($error) ?></p><?php endif ?>
<?php if($notice): ?><p class="notice" role="status"><?= h($notice) ?></p><?php endif ?>
<?php if($method==='email' && !empty($_SESSION['email_failed'])): ?><p class="error" role="alert">The code email could not be sent. Try sending it again, or use a recovery code.</p><?php endif ?>
<form method="post"><?= csrf() ?><label>Verification or recovery code<input name="code" autocomplete="one-time-code" maxlength="32" required autofocus></label><button class="button">Verify and sign in</button></form>
<?php if($method==='email'): ?><form method="post"><?= csrf() ?><input type="hidden" name="action" value="resend"><button class="button secondary">Email me a new code</button></form><?php endif ?>
<p class="small">This sign-in step expires after <?= $method==='email'?'ten':'five' ?> minutes. Codes can be used only once.</p><a href="/manage/login.php">Start sign-in again</a></section>
<?php layout_end(); ?>
