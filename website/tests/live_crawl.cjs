#!/usr/bin/env node
// Crawls the public website in a phone-sized browser and fails on problems a visitor would notice.
// Usage: node website/tests/live_crawl.cjs [base-url]   (default https://mweinmedical.co.ke)
// Needs the `playwright` package and its Chromium browser.
'use strict';
const { chromium, devices } = require('playwright');
const fs = require('fs');

const BASE = (process.argv[2] || process.env.LIVE_SITE_URL || 'https://mweinmedical.co.ke').replace(/\/+$/, '');
const ORIGIN = new URL(BASE).origin;
const MAX_PAGES = Number(process.env.CRAWL_MAX_PAGES || 80);
const SKIP = /^\/(manage|api)\//; // private or machine-only paths (also disallowed in robots.txt)
const UA_SUFFIX = ' MweinSiteCheck/1.0';

const pageIds = new Map(); // page url -> set of element ids
const problems = [];
const warnings = [];
const problem = (page, text) => problems.push(`${page}: ${text}`);

function normalise(href) {
  const url = new URL(href, BASE + '/');
  if (url.origin !== ORIGIN) return null;
  url.hash = '';
  if (url.pathname.endsWith('.html')) url.search = ''; // static pages ignore their query string
  if (url.pathname === '/index.html') url.pathname = '/';
  return url.href;
}

async function sitemapUrls(request) {
  try {
    const res = await request.get(BASE + '/sitemap.php');
    if (!res.ok()) { warnings.push(`sitemap.php returned ${res.status()}`); return []; }
    const xml = await res.text();
    if (!xml.includes('<urlset')) problem('/sitemap.php', 'is not a sitemap urlset');
    return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));
  } catch (e) { warnings.push(`sitemap.php could not be read: ${e.message}`); return []; }
}

(async () => {
  const browser = await chromium.launch();
  const phone = devices['Pixel 5'];
  const context = await browser.newContext({ ...phone, userAgent: phone.userAgent + UA_SUFFIX });
  // Keep this check out of the clinic's visitor statistics.
  await context.route(/\/api\/(visit|analytics)\.php/, route => route.abort());
  const queue = [BASE + '/', ...(await sitemapUrls(context.request))].map(normalise).filter(Boolean);
  const seen = new Set();
  const anchors = []; // [fromPage, pageUrl, id]
  const external = new Set();

  while (queue.length && seen.size < MAX_PAGES) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const path = new URL(url).pathname + new URL(url).search;
    if (SKIP.test(new URL(url).pathname)) continue;

    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push('script error: ' + e.message.split('\n')[0]));
    page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push('console error: ' + m.text().slice(0, 160)); });
    page.on('response', r => {
      if (r.status() >= 400 && new URL(r.url()).origin === ORIGIN) errors.push(`${r.status()} for ${new URL(r.url()).pathname}`);
    });
    let res;
    try { res = await page.goto(url, { waitUntil: 'load', timeout: 45000 }); }
    catch (e) { problem(path, 'did not load: ' + e.message.split('\n')[0]); await page.close(); continue; }
    if (!res || res.status() >= 400) { problem(path, `returned HTTP ${res ? res.status() : 'no response'}`); await page.close(); continue; }
    await page.waitForTimeout(800);

    const info = await page.evaluate(() => ({
      title: document.title.trim(),
      description: document.querySelector('meta[name="description"]')?.content?.trim() || '',
      h1: document.querySelectorAll('h1').length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      missingAlt: [...document.images].filter(i => !i.hasAttribute('alt')).map(i => i.getAttribute('src')),
      brokenImages: [...document.images].filter(i => i.complete && i.naturalWidth === 0 && i.loading !== 'lazy').map(i => i.getAttribute('src')),
      epoch: /\b1 (Jan|January) 1970\b/.test(document.body.innerText),
      links: [...document.querySelectorAll('a[href]')].map(a => a.href),
      ids: [...document.querySelectorAll('[id]')].map(e => e.id),
    }));
    const finalUrl = normalise(page.url()) || url;
    seen.add(finalUrl);

    if (!info.title) problem(path, 'has no <title>');
    if (!info.description) problem(path, 'has no meta description');
    if (info.h1 !== 1) problem(path, `has ${info.h1} <h1> headings (expected 1)`);
    if (info.overflow > 1) problem(path, `scrolls sideways on a phone by ${info.overflow}px`);
    if (info.missingAlt.length) problem(path, 'images without alt text: ' + info.missingAlt.join(', '));
    if (info.brokenImages.length) problem(path, 'images that failed to load: ' + info.brokenImages.join(', '));
    if (info.epoch) problem(path, 'shows the date 1 January 1970 (a missing date)');
    for (const e of new Set(errors)) problem(path, e);

    for (const href of info.links) {
      let link;
      try { link = new URL(href); } catch { problem(path, 'malformed link ' + href); continue; }
      if (!/^https?:$/.test(link.protocol)) continue;
      if (link.origin !== ORIGIN) { external.add(link.href); continue; }
      const target = normalise(href);
      if (link.hash.length > 1) anchors.push([path, target, decodeURIComponent(link.hash.slice(1))]);
      if (!seen.has(target)) queue.push(target);
    }
    const ids = new Set(info.ids);
    pageIds.set(finalUrl, ids);
    pageIds.set(url, ids);
    await page.close();
  }

  // Same-site #anchors must point at an element that exists on the target page.
  for (const [from, target, id] of anchors) {
    const ids = pageIds.get(target);
    if (ids && !ids.has(id)) problem(from, `links to #${id} on ${new URL(target).pathname}, which has no such element`);
  }

  // External links are reported but do not fail the run: some sites refuse automated requests.
  for (const href of external) {
    try {
      const r = await context.request.get(href, { maxRedirects: 5, timeout: 20000 });
      if (r.status() === 404 || r.status() === 410) warnings.push(`external link ${href} returned ${r.status()}`);
    } catch (e) { warnings.push(`external link ${href} could not be reached`); }
  }
  await browser.close();

  const lines = [`Checked ${new Set(pageIds.values()).size} pages on ${BASE} at phone size.`];
  lines.push(problems.length ? `\n${problems.length} problem(s):` : '\nNo problems found.');
  problems.forEach(p => lines.push('- ' + p));
  if (warnings.length) { lines.push(`\n${warnings.length} warning(s):`); warnings.forEach(w => lines.push('- ' + w)); }
  const report = lines.join('\n');
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Live website check\n\n' + report + '\n');
  process.exit(problems.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });

