import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const firebaseService = readFileSync(new URL('../src/services/firebase.service.ts', import.meta.url), 'utf8');
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const angular = JSON.parse(readFileSync(new URL('../angular.json', import.meta.url), 'utf8'));
const dashboard = readFileSync(new URL('../src/pages/dashboard/dashboard.component.ts', import.meta.url), 'utf8');

test('Vercel applies secure headers and keeps Angular direct routes reachable', () => {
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

  const rewrites = new Map(vercel.rewrites.map(({ source, destination }) => [source, destination]));
  for (const route of ['/login', '/dashboard', '/cookie-policy', '/privacy-policy', '/login/', '/dashboard/', '/cookie-policy/', '/privacy-policy/']) {
    assert.equal(rewrites.get(route), '/index.html');
  }
});

test('production Angular output does not inject executable inline scripts or critical styles', () => {
  const production = angular.projects.app.architect.build.configurations.production;
  assert.equal(production.optimization.styles.inlineCritical, false);
});

test('Firestore defaults to deny and prevents client self-enrollment or role assignment', () => {
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  assert.match(rules, /function isAdmin\(\)[\s\S]*request\.auth\.token\.email_verified == true/);
  assert.match(rules, /function isCustomer\(userId\)[\s\S]*get\(profilePath\)\.data\.role == 'customer'/);
  assert.match(rules, /allow create: if isAdmin\(\) && isValidUserProfile/);
  assert.match(rules, /request\.resource\.data\.role == resource\.data\.role/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['displayName', 'companyName', 'gstin', 'phone', 'planName', 'updatedAt'\]\)/);
});

test('Firestore validates and binds filing and consultation records to their document IDs and owners', () => {
  assert.match(rules, /function isValidFiling\(data, filingId\)/);
  assert.match(rules, /data\.id == filingId/);
  assert.match(rules, /function isValidConsultation\(data, consultationId\)/);
  assert.match(rules, /data\.id == consultationId/);
  assert.match(rules, /request\.resource\.data\.userId == resource\.data\.userId/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['status', 'updatedAt'\]\)/);
  assert.match(rules, /\(isAdmin\(\) \|\| isCustomer\(request\.resource\.data\.userId\)\)\s*&& isValidConsultation/);
});

test('auth uses session-or-memory persistence, verifies email, gates profiles, and sanitizes errors', () => {
  assert.match(firebaseService, /browserSessionPersistence/);
  assert.match(firebaseService, /inMemoryPersistence/);
  assert.doesNotMatch(firebaseService, /browserLocalPersistence|sessionStorage|localStorage/);
  assert.match(firebaseService, /if \(!user\.emailVerified\)/);
  assert.match(dashboard, /initialPassword: \['', \[Validators\.required, Validators\.minLength\(12\)/);
  assert.match(firebaseService, /auth\/account-not-provisioned/);
  assert.match(firebaseService, /console\.error\(`Firestore \$\{operationType\} operation failed\.`\)/);
  assert.doesNotMatch(firebaseService, /console\.(?:error|warn)\([^\n]*(?:error|err)\s*\)/i);
  assert.doesNotMatch(firebaseService, /authError\.set\(error\.message/);
});
