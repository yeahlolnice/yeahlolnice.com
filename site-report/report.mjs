#!/usr/bin/env node
// Site report for the websites hosted on the Pi.
//
//   node site-report/report.mjs check   quick up/down check, appended to history (run every 10 min)
//   node site-report/report.mjs         full report: uptime, SEO, broken links, traffic (run daily)
//
// Writes index.html, summary.json and history.jsonl to ~/site-reports
// (or the outDir set in ~/.config/site-report.json, or --out=DIR).
// Plain Node 18+, no npm install needed. See site-report/README.md.

import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import { connect as tlsConnect } from 'node:tls';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const UA = 'yeahlolnice-site-report/1.0';
const HERE = dirname(fileURLToPath(import.meta.url));
const DAY = 86400000;
// YYYY-MM-DD in the Pi's own time zone (not UTC), for the daily traffic bars.
const localDate = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const args = process.argv.slice(2);
const MODE = args.includes('check') ? 'check' : 'full';

// ---------- config ----------

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function loadConfig() {
  const base = readJson(join(HERE, 'sites.json'));
  const localFile = process.env.SITE_REPORT_CONFIG || join(homedir(), '.config', 'site-report.json');
  const local = existsSync(localFile) ? readJson(localFile) : {};
  const outArg = args.find((a) => a.startsWith('--out='));
  const outDir = resolve(outArg ? outArg.slice(6) : (local.outDir || join(homedir(), 'site-reports')).replace(/^~(?=\/|$)/, homedir()));
  const sites = base.sites.map((s) => {
    const extra = (local.sites || {})[s.name] || {};
    const logFiles = [].concat(extra.logFiles || extra.logFile || []);
    return { ...s, ...extra, logFiles, host: new URL(s.url).host };
  });
  return {
    sites,
    outDir,
    maxPages: local.maxPages || base.maxPages || 150,
    timeoutMs: local.timeoutMs || base.timeoutMs || 15000,
    historyDays: base.historyDays || 90,
  };
}

// ---------- fetching ----------

async function get(url, { redirect = 'follow', method = 'GET', timeoutMs } = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method, redirect,
      headers: { 'user-agent': UA, accept: 'text/html,*/*' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const type = res.headers.get('content-type') || '';
    const body = method === 'GET' && /text|xml|json|javascript/.test(type) ? await res.text() : '';
    if (!body) res.body?.cancel().catch(() => {});
    return { url, finalUrl: res.url || url, status: res.status, ms: Date.now() - started, type, headers: res.headers, body };
  } catch (err) {
    const error = err.name === 'TimeoutError' ? 'timed out' : err.cause?.code || err.cause?.message || err.message;
    return { url, finalUrl: url, status: 0, ms: Date.now() - started, type: '', headers: new Headers(), body: '', error };
  }
}

function tlsDaysLeft(host, timeoutMs) {
  return new Promise((done) => {
    const socket = tlsConnect({ host, port: 443, servername: host, timeout: timeoutMs }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      done(cert && cert.valid_to ? Math.floor((new Date(cert.valid_to) - Date.now()) / DAY) : null);
    });
    socket.on('error', () => done(null));
    socket.on('timeout', () => { socket.destroy(); done(null); });
  });
}

async function pool(items, limit, fn) {
  const out = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const n = i++;
      out[n] = await fn(items[n]);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------- uptime history ----------

function historyFile(cfg) { return join(cfg.outDir, 'history.jsonl'); }

function readHistory(cfg) {
  const file = historyFile(cfg);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

async function runChecks(cfg) {
  const results = await Promise.all(cfg.sites.map(async (site) => {
    const r = await get(site.url, { timeoutMs: cfg.timeoutMs });
    const ok = r.status >= 200 && r.status < 400;
    return { t: Date.now(), site: site.name, ok, status: r.status, ms: r.ms, ...(r.error ? { err: r.error } : {}) };
  }));
  appendFileSync(historyFile(cfg), results.map((r) => JSON.stringify(r)).join('\n') + '\n');
  // Keep the history file from growing forever.
  const history = readHistory(cfg);
  const cutoff = Date.now() - cfg.historyDays * DAY;
  if (history.length && history[0].t < cutoff) {
    writeFileSync(historyFile(cfg), history.filter((h) => h.t >= cutoff).map((h) => JSON.stringify(h)).join('\n') + '\n');
  }
  return results;
}

function uptimeStats(history, name) {
  const rows = history.filter((h) => h.site === name);
  const span = (days) => {
    const r = rows.filter((h) => h.t >= Date.now() - days * DAY);
    if (!r.length) return null;
    const up = r.filter((h) => h.ok);
    return {
      checks: r.length,
      uptime: (up.length / r.length) * 100,
      avgMs: up.length ? Math.round(up.reduce((a, h) => a + h.ms, 0) / up.length) : null,
    };
  };
  // Hourly average response time over the last 7 days, for the sparkline.
  const hours = new Map();
  for (const h of rows) {
    if (h.t < Date.now() - 7 * DAY || !h.ok) continue;
    const k = Math.floor(h.t / 3600000);
    const v = hours.get(k) || [0, 0];
    hours.set(k, [v[0] + h.ms, v[1] + 1]);
  }
  const spark = [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([, [sum, n]]) => Math.round(sum / n));
  const downs = rows.filter((h) => !h.ok).slice(-5).reverse();
  return { day: span(1), week: span(7), month: span(30), spark, downs };
}

// ---------- SEO audit ----------

const attrOf = (tag, name) => (tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')) || [])
  .slice(2).find((v) => v !== undefined);
const decode = (s = '') => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const metaContent = (html, key, value) => {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if ((attrOf(tag, key) || '').toLowerCase() === value) return decode(attrOf(tag, 'content') || '');
  }
  return null;
};
// Markup without comments or inline script bodies, so commented-out tags and
// HTML built inside JavaScript strings aren't counted as links or headings.
const visible = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1</script>');
const ASSET = /\.(css|js|mjs|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|map|mp3|mp4|webm|json|txt|xml|webmanifest|pdf|zip)$/i;

function auditPage(page) {
  const html = visible(page.body);
  const head = html.split(/<\/head>/i)[0];
  const body = html.slice(head.length);
  const title = decode((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
  const description = metaContent(head, 'name', 'description');
  const canonicalTag = (head.match(/<link\b[^>]*rel=["']?canonical[^>]*>/i) || [])[0];
  const canonical = canonicalTag ? attrOf(canonicalTag, 'href') : null;
  const robots = metaContent(head, 'name', 'robots') || '';
  const h1 = (body.match(/<h1\b/gi) || []).length;
  const imgs = body.match(/<img\b[^>]*>/gi) || [];
  const noAlt = imgs.filter((t) => attrOf(t, 'alt') === undefined).length;
  const issues = [];
  if (!title) issues.push('no <title>');
  else if (title.length > 65) issues.push(`title is long (${title.length} chars, aim for under 65)`);
  else if (title.length < 15) issues.push(`title is short (${title.length} chars)`);
  if (!description) issues.push('no meta description');
  else if (description.length > 165) issues.push(`description is long (${description.length} chars, aim for under 160)`);
  else if (description.length < 50) issues.push(`description is short (${description.length} chars)`);
  if (!canonical) issues.push('no canonical link');
  else if (canonical !== page.finalUrl) issues.push(`canonical points elsewhere (${canonical})`);
  if (!/<html\b[^>]*\blang=/i.test(html)) issues.push('no lang on <html>');
  if (!metaContent(head, 'name', 'viewport')) issues.push('no viewport meta');
  if (!metaContent(head, 'property', 'og:title')) issues.push('no share tags (og:title)');
  if (h1 === 0) issues.push('no <h1>');
  if (h1 > 1) issues.push(`${h1} <h1> tags`);
  if (noAlt) issues.push(`${noAlt} image${noAlt > 1 ? 's' : ''} without alt text`);
  if (/noindex/i.test(robots)) issues.push('marked noindex');
  return { title, description, noindex: /noindex/i.test(robots), issues, kb: Math.round(Buffer.byteLength(html) / 1024) };
}

function extractLinks(page, origin) {
  const html = visible(page.body);
  const pages = new Set();
  const assets = new Set();
  const add = (raw, asAsset) => {
    if (!raw || /^(mailto:|tel:|javascript:|data:|#)/i.test(raw)) return;
    let u;
    try { u = new URL(decode(raw), page.finalUrl); } catch { return; }
    if (u.origin !== origin) return;
    u.hash = '';
    if (asAsset || ASSET.test(u.pathname)) assets.add(u.href);
    else { u.search = ''; u.pathname = u.pathname.replace(/\/index\.html?$/i, '/'); pages.add(u.href); }
  };
  for (const tag of html.match(/<a\b[^>]*>/gi) || []) add(attrOf(tag, 'href'), false);
  for (const tag of html.match(/<(img|script)\b[^>]*>/gi) || []) add(attrOf(tag, 'src'), true);
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    if (/stylesheet|icon|manifest/i.test(attrOf(tag, 'rel') || '')) add(attrOf(tag, 'href'), true);
  }
  return { pages, assets };
}

async function auditSite(site, cfg) {
  const t = cfg.timeoutMs;
  const origin = new URL(site.url).origin;
  const [tlsDays, httpRes, robots, sitemap, gitConfig, envFile] = await Promise.all([
    tlsDaysLeft(site.host, t),
    get(`http://${site.host}/`, { redirect: 'manual', timeoutMs: t }),
    get(`${origin}/robots.txt`, { timeoutMs: t }),
    get(`${origin}/sitemap.xml`, { timeoutMs: t }),
    get(`${origin}/.git/config`, { redirect: 'manual', timeoutMs: t }),
    get(`${origin}/.env`, { redirect: 'manual', timeoutMs: t }),
  ]);

  const siteIssues = [];
  const httpsRedirect = [301, 302, 307, 308].includes(httpRes.status) && /^https:/i.test(httpRes.headers.get('location') || '');
  if (!httpsRedirect) siteIssues.push(httpRes.status ? `http:// does not redirect to https (got ${httpRes.status})` : 'http:// did not answer');
  if (tlsDays !== null && tlsDays < 14) siteIssues.push(`TLS certificate expires in ${tlsDays} days`);
  const robotsOk = robots.status === 200 && !/text\/html/.test(robots.type);
  if (!robotsOk) siteIssues.push('no robots.txt');
  else if (!/^sitemap:/im.test(robots.body)) siteIssues.push('robots.txt does not list the sitemap');
  if (/^\s*disallow:\s*\/\s*$/im.test(robots.body)) siteIssues.push('robots.txt blocks the whole site');
  const sitemapUrls = sitemap.status === 200 ? [...sitemap.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decode(m[1])) : [];
  if (!sitemapUrls.length) siteIssues.push('no sitemap.xml (or it lists no pages)');
  if (gitConfig.status === 200 && /\[core\]/.test(gitConfig.body)) siteIssues.push('/.git/ is publicly readable: block it in the web server');
  if (envFile.status === 200 && !/text\/html/.test(envFile.type)) siteIssues.push('/.env is publicly readable');

  // Crawl: home page, then everything in the sitemap, then any internal links found.
  const queue = [site.url, ...sitemapUrls.filter((u) => u.startsWith(origin))];
  const seen = new Set(queue);
  const linkedFrom = new Map();
  const assets = new Map();
  const pages = [];
  while (queue.length && pages.length < cfg.maxPages) {
    const batch = queue.splice(0, Math.min(4, cfg.maxPages - pages.length));
    const results = await pool(batch, 4, (u) => get(u, { timeoutMs: t }));
    for (const r of results) {
      const page = { url: r.url, finalUrl: r.finalUrl, status: r.status, ms: r.ms, error: r.error, from: linkedFrom.get(r.url) };
      if (r.status === 200 && /text\/html/.test(r.type)) {
        Object.assign(page, auditPage(r));
        const links = extractLinks(r, origin);
        for (const l of links.pages) {
          if (!linkedFrom.has(l)) linkedFrom.set(l, r.url);
          if (!seen.has(l)) { seen.add(l); queue.push(l); }
        }
        for (const a of links.assets) if (!assets.has(a)) assets.set(a, r.url);
      }
      pages.push(page);
    }
  }
  const assetResults = await pool([...assets.keys()], 6, (u) => get(u, { method: 'HEAD', timeoutMs: t }));
  const broken = [
    ...pages.filter((p) => p.status >= 400 || p.status === 0).map((p) => ({ url: p.url, status: p.status || p.error, from: p.from })),
    ...assetResults.filter((a) => a.status >= 400 || a.status === 0).map((a) => ({ url: a.url, status: a.status || a.error, from: assets.get(a.url) })),
  ];

  const ok = pages.filter((p) => p.title !== undefined);
  const dupes = (key) => {
    const m = new Map();
    for (const p of ok) if (p[key]) m.set(p[key], [...(m.get(p[key]) || []), p.url]);
    return [...m.entries()].filter(([, urls]) => urls.length > 1).map(([value, urls]) => ({ value, urls }));
  };
  const totalChecks = ok.length * 10;
  const failed = ok.reduce((a, p) => a + p.issues.filter((i) => i !== 'marked noindex').length, 0);
  const seoScore = totalChecks ? Math.max(0, Math.round(100 * (1 - failed / totalChecks))) : null;
  const sitemapSet = new Set(sitemapUrls);
  const notInSitemap = sitemapUrls.length ? ok.filter((p) => !p.noindex && !sitemapSet.has(p.finalUrl)).map((p) => p.finalUrl) : [];

  return {
    tlsDays, httpsRedirect, siteIssues, sitemapCount: sitemapUrls.length,
    pages: ok, crawled: pages.length, hitLimit: pages.length >= cfg.maxPages,
    avgPageMs: ok.length ? Math.round(ok.reduce((a, p) => a + p.ms, 0) / ok.length) : null,
    seoScore, broken, assetsChecked: assets.size,
    dupTitles: dupes('title'), dupDescriptions: dupes('description'), notInSitemap,
  };
}

// ---------- traffic from access logs ----------

const LOG_LINE = /^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) (\S+)[^"]*" (\d{3}) (\S+)(?: "([^"]*)" "([^"]*)")?/;
const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const BOT_NAMES = ['Googlebot', 'bingbot', 'DuckDuckBot', 'YandexBot', 'Baiduspider', 'Applebot', 'GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot', 'Claude-User', 'PerplexityBot', 'Bytespider', 'CCBot', 'meta-externalagent', 'facebookexternalhit', 'AhrefsBot', 'SemrushBot', 'MJ12bot', 'DotBot', 'PetalBot', 'DataForSeoBot', 'Amazonbot', 'Censys', 'zgrab', 'Expanse', 'curl', 'Wget', 'python-requests', 'Go-http-client'];
const BOT_UA = /bot|crawl|spider|slurp|scan|curl|wget|python|httpclient|http-client|headless|java\/|axios|node-fetch|undici|scrapy|okhttp|libwww|facebookexternalhit|preview|monitor|uptime|zgrab|masscan|nmap|site-report/i;
const PROBE = /wp-|xmlrpc|\.env|\.git|phpmyadmin|\.php|cgi-bin|\/actuator|\.aws|\.ssh|\/admin|\/boaform|\/HNAP/i;

function parseLogDate(s) {
  const m = s.match(/^(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/);
  if (!m) return NaN;
  const utc = Date.UTC(+m[3], MONTHS[m[2]], +m[1], +m[4], +m[5], +m[6]);
  const offset = (+m[8] * 60 + +m[9]) * 60000 * (m[7] === '+' ? 1 : -1);
  return utc - offset;
}

function logFilesFor(site) {
  const files = [];
  for (const f of site.logFiles) {
    const path = f.replace(/^~(?=\/)/, homedir());
    const dir = dirname(path);
    const name = basename(path);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (entry === name || new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.\\d+(\\.gz)?$`).test(entry)) files.push(join(dir, entry));
    }
  }
  return files;
}

function readLog(file) {
  try {
    const raw = readFileSync(file);
    return (file.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8');
  } catch { return ''; }
}

function botName(ua) {
  if (!ua || ua === '-') return '(no user agent)';
  return BOT_NAMES.find((b) => ua.toLowerCase().includes(b.toLowerCase())) || 'other bots';
}

function traffic(site) {
  const files = logFilesFor(site);
  if (!files.length) return null;
  const since = Date.now() - 7 * DAY;
  const daily = new Map();
  for (let d = 6; d >= 0; d--) daily.set(localDate(Date.now() - d * DAY), { views: 0, visitors: new Set() });
  const pages = new Map(); const refs = new Map(); const bots = new Map(); const notFound = new Map();
  const visitors = new Set();
  let views = 0, botHits = 0, probes = 0, total = 0;
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const file of files) {
    for (const line of readLog(file).split('\n')) {
      const m = line.match(LOG_LINE);
      if (!m) continue;
      const t = parseLogDate(m[2]);
      if (!(t >= since)) continue;
      const [, ip, , method, rawPath, status, , ref = '-', ua = '-'] = m;
      const path = rawPath.split('?')[0];
      total++;
      if (status === '404') bump(notFound, path);
      if (PROBE.test(path)) probes++;
      const isBot = !ua || ua === '-' || BOT_UA.test(ua) || PROBE.test(path);
      if (isBot) { botHits++; bump(bots, botName(ua)); continue; }
      if (method !== 'GET' || !['200', '304'].includes(status) || ASSET.test(path)) continue;
      views++;
      bump(pages, path);
      const who = `${ip} ${ua}`;
      visitors.add(who);
      const day = daily.get(localDate(t));
      if (day) { day.views++; day.visitors.add(who); }
      if (ref !== '-') {
        try {
          const host = new URL(ref).host.replace(/^www\./, '');
          if (host && host !== site.host.replace(/^www\./, '')) bump(refs, host);
        } catch { /* not a URL */ }
      }
    }
  }
  const top = (m, n = 10) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
  return {
    files: files.length, total, views, visitors: visitors.size, botHits, probes,
    daily: [...daily.entries()].map(([date, d]) => ({ date, views: d.views, visitors: d.visitors.size })),
    topPages: top(pages), topRefs: top(refs), topBots: top(bots, 8), top404: top(notFound),
  };
}

// ---------- HTML report ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (v) => (v == null ? '–' : `${v.toFixed(v >= 99.95 || v === 0 ? 0 : 2)}%`);
const shortUrl = (u, origin) => esc(String(u).replace(origin, '') || '/');

function sparkline(values) {
  if (values.length < 2) return '';
  const w = 220, h = 36, max = Math.max(...values), min = Math.min(...values);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / (max - min || 1)) * (h - 4)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="response time, last 7 days"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

function table(headers, rows, empty = 'nothing to show') {
  if (!rows.length) return `<p class="muted">${esc(empty)}</p>`;
  return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function siteSection(s) {
  const { site, check, up, audit, traffic: tr } = s;
  const origin = new URL(site.url).origin;
  const status = check.ok ? `<span class="good">up</span> · ${check.status} · ${check.ms} ms` : `<span class="bad">down</span> · ${esc(check.status || check.err)}`;
  const tls = audit.tlsDays == null ? '–' : `<span class="${audit.tlsDays < 14 ? 'bad' : audit.tlsDays < 30 ? 'warn' : ''}">${audit.tlsDays} days</span>`;
  const pageRows = audit.pages.filter((p) => p.issues.length).sort((a, b) => b.issues.length - a.issues.length)
    .map((p) => [`<a href="${esc(p.finalUrl)}">${shortUrl(p.finalUrl, origin)}</a>`, esc(p.issues.join(' · '))]);
  const cleanPages = audit.pages.length - pageRows.length;
  let html = `<section id="${esc(site.name)}">
  <h2>${esc(site.name)}</h2>
  <div class="tiles">
    <div><b>now</b>${status}</div>
    <div><b>uptime 24h / 7d / 30d</b>${pct(up.day?.uptime)} / ${pct(up.week?.uptime)} / ${pct(up.month?.uptime)}</div>
    <div><b>avg response 7d</b>${up.week?.avgMs ?? '–'} ms ${sparkline(up.spark)}</div>
    <div><b>SEO score</b><span class="${audit.seoScore >= 90 ? 'good' : audit.seoScore >= 70 ? 'warn' : 'bad'}">${audit.seoScore ?? '–'}</span> / 100</div>
    <div><b>pages crawled</b>${audit.pages.length}${audit.hitLimit ? ' (limit reached)' : ''} · sitemap ${audit.sitemapCount}</div>
    <div><b>TLS certificate</b>${tls}</div>
  </div>`;
  if (up.downs.length) {
    html += `<h3>recent failed checks</h3>${table(['when', 'result'], up.downs.map((d) => [esc(new Date(d.t).toLocaleString('en-AU')), esc(d.err || d.status)]))}`;
  }
  html += `<h3>site checks</h3>${audit.siteIssues.length ? `<ul>${audit.siteIssues.map((i) => `<li class="warn">${esc(i)}</li>`).join('')}</ul>` : '<p class="good">https redirect, robots.txt and sitemap all look right.</p>'}`;
  html += `<h3>broken links (${audit.broken.length})</h3>${table(['link', 'status', 'found on'], audit.broken.map((b) => [shortUrl(b.url, origin), esc(b.status), b.from ? `<a href="${esc(b.from)}">${shortUrl(b.from, origin)}</a>` : '–']), `none across ${audit.crawled} pages and ${audit.assetsChecked} files`)}`;
  html += `<h3>page SEO (${cleanPages} of ${audit.pages.length} pages clean)</h3>${table(['page', 'issues'], pageRows, audit.pages.length ? 'every page passed' : 'no pages could be read')}`;
  if (audit.dupTitles.length || audit.dupDescriptions.length) {
    const rows = [...audit.dupTitles.map((d) => ['title', esc(d.value), d.urls.length]), ...audit.dupDescriptions.map((d) => ['description', esc(d.value), d.urls.length])];
    html += `<h3>duplicates</h3>${table(['what', 'text', 'pages'], rows)}`;
  }
  if (audit.notInSitemap.length) {
    html += `<h3>pages missing from sitemap.xml (${audit.notInSitemap.length})</h3><p class="muted">${audit.notInSitemap.slice(0, 30).map((u) => shortUrl(u, origin)).join(' · ')}</p>`;
  }
  if (tr) {
    const maxViews = Math.max(1, ...tr.daily.map((d) => d.views));
    html += `<h3>traffic, last 7 days</h3>
  <div class="tiles">
    <div><b>page views (people)</b>${tr.views}</div>
    <div><b>visitors</b>${tr.visitors}</div>
    <div><b>bot requests</b>${tr.botHits} of ${tr.total}</div>
    <div><b>scanner probes</b>${tr.probes}</div>
  </div>
  <div class="bars">${tr.daily.map((d) => `<div title="${d.views} views, ${d.visitors} visitors"><i style="height:${Math.round((d.views / maxViews) * 100)}%"></i><span>${esc(d.date.slice(5))}</span></div>`).join('')}</div>
  <div class="cols">
    <div><h4>top pages</h4>${table(['page', 'views'], tr.topPages.map(([p, n]) => [esc(p), n]))}</div>
    <div><h4>where people came from</h4>${table(['site', 'visits'], tr.topRefs.map(([h, n]) => [esc(h), n]), 'no referrers (direct visits only)')}</div>
    <div><h4>bots</h4>${table(['bot', 'requests'], tr.topBots.map(([b, n]) => [esc(b), n]))}</div>
    <div><h4>not found (404)</h4>${table(['path', 'hits'], tr.top404.map(([p, n]) => [esc(p), n]))}</div>
  </div>`;
  } else {
    html += `<h3>traffic</h3><p class="muted">No access log set for this site. Add its log path in ~/.config/site-report.json to see visits, top pages, referrers and bots (see site-report/README.md).</p>`;
  }
  return html + '\n</section>';
}

function renderReport(results, generatedAt) {
  const summary = table(['site', 'now', 'uptime 7d', 'SEO', 'broken', 'site issues', 'views 7d'], results.map((s) => [
    `<a href="#${esc(s.site.name)}">${esc(s.site.name)}</a>`,
    s.check.ok ? '<span class="good">up</span>' : '<span class="bad">down</span>',
    pct(s.up.week?.uptime),
    s.audit.seoScore ?? '–',
    s.audit.broken.length ? `<span class="bad">${s.audit.broken.length}</span>` : '0',
    s.audit.siteIssues.length ? `<span class="warn">${s.audit.siteIssues.length}</span>` : '0',
    s.traffic ? s.traffic.views : '–',
  ]));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="robots" content="noindex, nofollow" />
<title>site report · ${esc(generatedAt.toLocaleDateString('en-AU'))}</title>
<style>
  :root { --bg:#0d0d0f; --surface:#17171b; --line:#2a2a31; --text:#e8e6e1; --muted:#8a877f; --good:#7bd88f; --warn:#f2c14e; --bad:#ff6b6b; --accent:#c8f169; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.5 ui-monospace, "DM Mono", Menlo, Consolas, monospace; }
  main { max-width:1100px; margin:0 auto; padding:32px 24px 80px; }
  h1 { font-size:28px; margin:0 0 4px; } h1 span { color:var(--accent); }
  h2 { font-size:20px; margin:48px 0 12px; padding-top:16px; border-top:1px solid var(--line); }
  h3 { font-size:14px; text-transform:lowercase; color:var(--accent); margin:24px 0 8px; }
  h4 { font-size:13px; margin:0 0 6px; color:var(--muted); }
  a { color:inherit; } .muted { color:var(--muted); }
  .good { color:var(--good); } .warn { color:var(--warn); } .bad { color:var(--bad); }
  .tiles { display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:8px; }
  .tiles > div { background:var(--surface); border:1px solid var(--line); border-radius:8px; padding:10px 12px; }
  .tiles b { display:block; font-weight:400; color:var(--muted); font-size:12px; }
  .spark { display:block; margin-top:4px; color:var(--accent); }
  table { width:100%; border-collapse:collapse; } th, td { text-align:left; padding:5px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { color:var(--muted); font-weight:400; font-size:12px; } td { word-break:break-word; }
  .cols { display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:16px; margin-top:12px; }
  .bars { display:flex; gap:6px; height:110px; align-items:flex-end; margin:12px 0; }
  .bars > div { flex:1; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; }
  .bars i { display:block; width:100%; background:var(--accent); border-radius:3px 3px 0 0; min-height:2px; }
  .bars span { font-size:11px; color:var(--muted); margin-top:4px; }
  ul { margin:0; padding-left:18px; }
</style>
</head>
<body>
<main>
  <h1>site <span>report</span></h1>
  <p class="muted">generated ${esc(generatedAt.toLocaleString('en-AU'))} on the Pi · uptime from checks in history.jsonl · traffic from web server logs</p>
  ${summary}
  ${results.map(siteSection).join('\n')}
</main>
</body>
</html>
`;
}

// ---------- main ----------

async function main() {
  const cfg = loadConfig();
  mkdirSync(cfg.outDir, { recursive: true });
  const checks = await runChecks(cfg);
  for (const c of checks) console.log(`${c.ok ? 'up  ' : 'DOWN'} ${c.site} ${c.status || c.err} ${c.ms}ms`);
  if (MODE === 'check') return;

  const history = readHistory(cfg);
  const results = [];
  for (const site of cfg.sites) {
    console.log(`auditing ${site.name}…`);
    const audit = await auditSite(site, cfg);
    results.push({ site, check: checks.find((c) => c.site === site.name), up: uptimeStats(history, site.name), audit, traffic: traffic(site) });
  }
  const now = new Date();
  writeFileSync(join(cfg.outDir, 'index.html'), renderReport(results, now));
  writeFileSync(join(cfg.outDir, 'summary.json'), JSON.stringify({
    generatedAt: now.toISOString(),
    sites: results.map((s) => ({
      name: s.site.name, up: s.check.ok, uptime7d: s.up.week?.uptime ?? null, avgMs7d: s.up.week?.avgMs ?? null,
      tlsDays: s.audit.tlsDays, seoScore: s.audit.seoScore, brokenLinks: s.audit.broken.length,
      siteIssues: s.audit.siteIssues, pageViews7d: s.traffic?.views ?? null, visitors7d: s.traffic?.visitors ?? null,
    })),
  }, null, 2));
  console.log(`report written to ${join(cfg.outDir, 'index.html')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
