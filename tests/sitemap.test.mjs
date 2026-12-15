import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sitemap = readFileSync(new URL('../public/sitemap.xml', import.meta.url), 'utf8');
const robots = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');

test('sitemap.xml defines valid canonical URLs and omits private portal routes', () => {
  assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(sitemap, /<loc>https:\/\/rishijha\.vercel\.app\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/rishijha\.vercel\.app\/privacy-policy<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/rishijha\.vercel\.app\/cookie-policy<\/loc>/);
  assert.doesNotMatch(sitemap, /\/dashboard|\/login/);
});

test('robots.txt points to the canonical sitemap.xml URL', () => {
  assert.match(robots, /^User-agent: \*/m);
  assert.match(robots, /^Disallow: \/dashboard/m);
  assert.match(robots, /^Sitemap: https:\/\/rishijha\.vercel\.app\/sitemap\.xml/m);
});
