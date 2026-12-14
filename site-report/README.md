# site report

One page that shows how the sites on the Pi are doing: up or down, uptime,
response time, TLS certificate, SEO problems, broken links and, if you point
it at the web server's access logs, traffic (page views, visitors, top pages,
where people came from, bots and scanners, 404s).

Plain Node 18 or newer. Nothing to `npm install`.

## What it checks

| Area | Checks |
|---|---|
| Uptime | Fetches each home page every run of `check`; the report shows 24 h, 7 day and 30 day uptime, average response time, a 7 day response-time line and the last failed checks. |
| Site | http to https redirect, TLS certificate days left, robots.txt (and that it lists the sitemap), sitemap.xml, and whether `/.git/` or `/.env` can be read from the web. |
| Pages | Crawls the home page, every sitemap URL and every internal link (up to `maxPages`). Per page: title and description present and a sensible length, canonical link, `lang`, viewport, share tags, one `<h1>`, images without alt text, noindex. Also duplicate titles and descriptions, pages missing from the sitemap, and an overall SEO score. |
| Broken links | Every internal page link, image, script and stylesheet, with the page it was found on. |
| Traffic | Optional, from nginx or Apache "combined" access logs (rotated `.1` and `.N.gz` files are read too). Last 7 days. |

## Set up on the Pi

1. Pull this branch once it's merged. The sites to check are in `site-report/sites.json`.
2. Try it:

   ```sh
   node site-report/report.mjs
   ```

   The report goes to `~/site-reports/index.html`, outside the web root, so it isn't public.
3. Add two cron jobs (`crontab -e`), changing the path to where this repo lives on the Pi:

   ```cron
   */10 * * * * cd /path/to/yeahlolnice.com && node site-report/report.mjs check >/dev/null 2>&1
   15 6 * * *   cd /path/to/yeahlolnice.com && node site-report/report.mjs >/dev/null 2>&1
   ```

   The first records up/down every 10 minutes. The second builds the full report every morning at 6:15.
4. To look at it from another computer at home:

   ```sh
   cd ~/site-reports && python3 -m http.server 8099
   ```

   then open `http://<pi address>:8099`. (Or copy `index.html` over, or serve the folder behind Cloudflare Access.)

## Traffic from access logs

Create `~/.config/site-report.json` on the Pi (this file stays off GitHub). See `config.example.json`:

```json
{
  "outDir": "~/site-reports",
  "sites": {
    "yeahlolnice.com": { "logFile": "/var/log/nginx/yeahlolnice.access.log" }
  }
}
```

- Give each site its own log file. If every site writes to one shared log, the numbers get mixed.
- The user running cron needs read access to the logs (on Raspberry Pi OS: `sudo usermod -aG adm $USER`).
- Behind a Cloudflare tunnel every request comes from the tunnel, so the log shows one IP. Log the real visitor IP instead or the visitor count will be too low. In nginx:

  ```nginx
  set_real_ip_from 127.0.0.1;
  real_ip_header CF-Connecting-IP;
  ```

The checker identifies itself as `yeahlolnice-site-report/1.0`, and those requests are counted as a bot, so they don't inflate the traffic numbers.

## Other options

- `node site-report/report.mjs --out=/some/folder` writes the report somewhere else.
- `SITE_REPORT_CONFIG=/path/to/file.json` uses a different local config.
- `summary.json` (next to the report) has the headline numbers if you want to feed them into something else later.
