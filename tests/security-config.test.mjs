import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const firebaseService = readFileSync(new URL('../src/services/firebase.service.ts', import.meta.url), 'utf8');
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const angular = JSON.parse(readFileSync(new URL('../angular.json', import.meta.url), 'utf8'));

test('deployment headers enforce transport, framing, content type, referrer and permissions policies', () => {
  const headers = new Map(vercel.headers.flatMap((entry) => entry.headers.map(({ key, value }) => [key.toLowerCase(), value])));
  assert.match(headers.get('strict-transport-security') || '', /max-age=31536000/);
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('x-frame-options'), 'DENY');
  assert.equal(headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.ok(headers.has('permissions-policy'));

  const csp = headers.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /fonts\.googleapis\.com/);
  assert.match(csp, /fonts\.gstatic\.com/);
  assert.match(csp, /googleapis\.com/);
  assert.match(csp, /firebaseapp\.com/);
});

test('production Angular output does not require injected inline critical CSS scripts', () => {
  const production = angular.projects.app.architect.build.configurations.production;
  assert.equal(production.optimization.styles.inlineCritical, false);
});

test('Firestore defaults to deny and client profiles cannot introduce trusted fields', () => {
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  assert.match(rules, /allow get: if isOwner\(userId\);\s*allow list: if false;/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(\['uid', 'email', 'displayName', 'photoURL', 'createdAt', 'updatedAt'\]\)/);
  assert.match(rules, /data\.email == request\.auth\.token\.email/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['displayName', 'photoURL', 'updatedAt'\]\)/);
});

test('consultation ownership and fields are validated and ownership cannot be reassigned', () => {
  assert.match(rules, /function isValidConsultation\(data\)/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(\['userId', 'name', 'email', 'phone', 'serviceType', 'message', 'createdAt'\]\)/);
  assert.match(rules, /data\.message\.size\(\) <= 1500/);
  assert.match(rules, /request\.resource\.data\.userId == resource\.data\.userId/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['name', 'email', 'phone', 'serviceType', 'message'\]\)/);
});

test('client auth uses session persistence and avoids exposing raw SDK errors', () => {
  assert.match(firebaseService, /browserSessionPersistence/);
  assert.match(firebaseService, /setPersistence\(auth, browserSessionPersistence\)/);
  assert.doesNotMatch(firebaseService, /console\.(?:error|warn)\([^\n]*(?:error|err)\s*\)/i);
  assert.doesNotMatch(firebaseService, /authError\.set\(error\.message/);
});
