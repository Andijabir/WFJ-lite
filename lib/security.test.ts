import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidEmail,
  hashPassword,
  verifyPassword,
  generateApiKey,
  hashApiKey,
  signSessionToken,
  verifySessionToken,
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
  buildOtpAuthUri,
  confinePublicHtmlPath,
} from './security';

test('email validation requires @ and valid sides', () => {
  assert.equal(isValidEmail('owner@example.com'), true);
  assert.equal(isValidEmail('vibe@local'), true);
  assert.equal(isValidEmail('notanemail'), false);
  assert.equal(isValidEmail('@missinglocal'), false);
  assert.equal(isValidEmail('missingdomain@'), false);
  assert.equal(isValidEmail('has space@example.com'), false);
});

test('scrypt password hashing and constant-time verification', () => {
  const hash = hashPassword('hunter2secure');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyPassword('hunter2secure', hash), true);
  assert.equal(verifyPassword('wrongpass', hash), false);
  assert.equal(verifyPassword('hunter2secure', 'malformed'), false);
});

test('API key generation produces prefixed token and deterministic SHA-256 hash', () => {
  const created = generateApiKey();
  assert.ok(created.rawKey.startsWith('wjfl_'));
  assert.equal(created.prefix, created.rawKey.slice(0, 12));
  assert.equal(created.keyHash, hashApiKey(created.rawKey));
  assert.equal(created.keyHash.length, 64);
});

test('session token signs, verifies, and rejects tampered or expired tokens', () => {
  const secret = 'test-signing-secret-with-enough-length';
  const { token, payload } = signSessionToken('owner@example.com', 60, secret);
  const verified = verifySessionToken(token, secret);
  assert.ok(verified);
  assert.equal(verified.email, 'owner@example.com');
  assert.equal(verified.jti, payload.jti);

  const tampered = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
  assert.equal(verifySessionToken(tampered, secret), null);
  assert.equal(verifySessionToken(token, 'wrong-secret-with-enough-length'), null);

  const { token: expired } = signSessionToken('owner@example.com', -10, secret);
  assert.equal(verifySessionToken(expired, secret), null);
});

test('RFC 6238 TOTP generation and verification with drift window', () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 32);
  const now = 1_700_000_000_000;
  const codeNow = generateTotpCode(secret, now);
  assert.match(codeNow, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, codeNow, now), true);
  // 30 seconds ahead should still pass inside +/-1 step drift window
  assert.equal(verifyTotpCode(secret, codeNow, now + 30_000), true);
  // 90 seconds ahead should fail outside +/-1 step drift window
  assert.equal(verifyTotpCode(secret, codeNow, now + 90_000), false);
  assert.equal(verifyTotpCode(secret, '000000', now), codeNow === '000000');

  const uri = buildOtpAuthUri('owner@example.com', secret);
  assert.ok(uri.startsWith('otpauth://totp/WJF-lite%3Aowner%40example.com'));
  assert.ok(uri.includes(`secret=${secret}`));
});

test('public_html path confinement blocks traversal and absolute paths', () => {
  const base = '/var/www/public_html';
  assert.equal(
    confinePublicHtmlPath(base, 'assets/app.js'),
    '/var/www/public_html/assets/app.js'
  );
  assert.throws(() => confinePublicHtmlPath(base, '../etc/passwd'));
  assert.throws(() => confinePublicHtmlPath(base, '/etc/passwd'));
  assert.throws(() => confinePublicHtmlPath(base, 'foo/../../secret.env'));
});
