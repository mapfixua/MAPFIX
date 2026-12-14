'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const auth = require('../public/js/auth-flow.js');
const oauth = require('../oauth-auth.js');

test('login redirect keeps a safe claim return path', () => {
  const next = '/p/loc-1?claim=1';
  assert.equal(auth.loginRedirectHref(next, 'client'), next);
  assert.equal(auth.loginRedirectHref(next, 'provider'), next);
  assert.equal(auth.loginRedirectHref('//evil.example/p/x?claim=1', 'client'), '/client');
  assert.equal(auth.loginRedirectHref('https://evil.example/p/x?claim=1', 'provider'), '/admin');
  assert.equal(auth.loginRedirectHref('/admin?pane=locations', 'provider'), '/admin?pane=locations');
  assert.equal(auth.safeNextPath('/\\evil'), '');
  assert.equal(auth.loginRedirectHref('', 'client'), '/client');
});

test('oauth keeps provider role for claim and for provider signup without a company name', () => {
  assert.equal(oauth.oauthSignupRole({ role: 'provider' }), 'provider');
  assert.equal(oauth.oauthSignupRole({ role: 'provider', companyName: '' }), 'provider');
  assert.equal(oauth.oauthSignupRole({ role: 'client', next: '/p/loc-1?claim=1' }), 'provider');
  assert.equal(oauth.oauthSignupRole({ role: 'admin', next: '/p/loc-1?claim=1' }), 'provider');
  assert.equal(oauth.oauthSignupRole({ role: 'admin' }), 'client');
  assert.equal(oauth.oauthSignupRole({ role: 'client', next: 'https://evil.example/?claim=1' }), 'client');
  assert.equal(oauth.oauthSignupRole({ role: 'client' }), 'client');
  const src = fs.readFileSync(path.join(__dirname, '../oauth-auth.js'), 'utf8');
  assert.match(src, /oauthSignupRole\(\{ role, next \}\)/);
  assert.doesNotMatch(src, /role === 'provider' && companyName/);
});

test('tg_invite defaults to a locked provider and claim registration carries the card', () => {
  const tg = auth.claimRegistrationState({ utm_source: 'tg_invite' });
  assert.equal(tg.role, 'provider');
  assert.equal(tg.roleLocked, true);
  assert.equal(tg.claiming, false);
  assert.equal(tg.companyRequired, true);

  const claim = auth.claimRegistrationState({
    next: '/p/loc-9?claim=1',
    title: 'Ремонт взуття',
    phone: '+380501112233',
    utm_source: 'card_cta',
  });
  assert.equal(claim.claiming, true);
  assert.equal(claim.role, 'provider');
  assert.equal(claim.roleLocked, true);
  assert.equal(claim.hideOptionalFields, true);
  assert.equal(claim.companyRequired, true);
  assert.equal(claim.phoneRequired, true);
  assert.equal(claim.phone, '+380501112233');
  assert.equal(claim.title, 'Ремонт взуття');
  assert.equal(claim.subtitle, 'Ви забираєте картку „Ремонт взуття"');
  assert.equal(claim.subtitle.includes('—'), false);
  assert.equal(auth.CLAIM_SENT_MESSAGE.includes('—'), false);
  assert.match(auth.CLAIM_SENT_MESSAGE, /Заявку надіслано/);

  const client = auth.claimRegistrationState({ role: 'client' });
  assert.equal(client.role, 'client');
  assert.equal(client.roleLocked, false);
  assert.equal(client.companyRequired, false);

  const fromLink = auth.claimRegistrationState({ role: 'provider' });
  assert.equal(fromLink.role, 'provider');
  assert.equal(fromLink.roleLocked, false);
  assert.equal(fromLink.companyRequired, true);
  assert.match(fromLink.subtitle, /акаунт майстра/);
});

test('cyrillic login is transliterated and in-app webviews are detected', () => {
  assert.equal(auth.suggestLogin('Швейний салон'), 'shveinyi_salon');
  assert.equal(auth.suggestLogin('orenda_kvartyra'), 'orenda_kvartyra');
  assert.equal(auth.suggestLogin('аб'), '');
  assert.equal(
    auth.suggestLoginFromContext({ login: '!!!', companyName: 'Салон', phone: '+380501112233' }),
    'salon'
  );
  assert.equal(
    auth.suggestLoginFromContext({ login: '', companyName: 'аб', phone: '+380501112233' }),
    'm_1112233'
  );
  assert.equal(auth.isInAppWebView('Mozilla/5.0 Instagram 123'), true);
  assert.equal(auth.isInAppWebView('Mozilla FBAN/FBIOS FBAV/1'), true);
  assert.equal(auth.isInAppWebView('Mozilla Telegram 10'), true);
  assert.equal(auth.isInAppWebView('Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36'), false);
  assert.equal(auth.WEBVIEW_HINT.includes('—'), false);
});

test('login and register pages keep claim return, Ukrainian login hints, and CSP', () => {
  const root = path.join(__dirname, '..');
  const login = fs.readFileSync(path.join(root, 'public/login.html'), 'utf8');
  const register = fs.readFileSync(path.join(root, 'public/register.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/css/mapfix-map.css'), 'utf8');
  const headers = fs.readFileSync(path.join(root, 'security-headers.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

  assert.match(login, /loginRedirectHref/);
  assert.match(login, /\/js\/auth-flow\.js/);
  assert.doesNotMatch(login, /pathOnly === '\/admin'/);
  assert.match(login, /isInAppWebView/);
  assert.match(login, /oauthNextFields/);

  assert.match(register, /claimRegistrationState/);
  assert.match(register, /autocapitalize="none"/);
  assert.doesNotMatch(register, /pattern="\[A-Za-z0-9/);
  assert.match(register, /id="claimAfter"/);
  assert.match(register, /Ви вже увійшли/);
  assert.match(register, /Продовжити забирати картку/);
  assert.match(register, /Заявку надіслано, ми зв’яжемося для підтвердження на номер із картки/);
  assert.doesNotMatch(register, /id="openTelegramBtn"[^>]*target="_blank"/);
  assert.match(register, /!flow\.claiming/);
  assert.match(register, /hideOptionalFields/);

  assert.match(css, /\.claim-phone-form input\[type="tel"\] \{[\s\S]*font-size:\s*16px;/);
  assert.match(headers, /form-action 'self'/);
  assert.match(server, /app\.get\('\/api\/locations\/:id\/claim-telegram'/);
  assert.match(server, /claimRegisterPath\(locationId, submittedPhone, \{ title: loc\.title \}\)/);
});
