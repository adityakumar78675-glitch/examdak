# ExamDak — Har Exam Ki Sahi Jankari

A fast, 100% static public alert portal hosted on GitHub Pages featuring **217 verified live alerts** across:

- **Latest Jobs** (65)
- **Admit Cards** (42)
- **Results** (36)
- **Answer Keys** (25)
- **Exam Updates** (49)

## Live Site

- **Website:** https://adityakumar78675-glitch.github.io/examdak/
- **Telegram:** https://t.me/ExamDak
- **Instagram:** https://www.instagram.com/adi_gargreel
- **YouTube:** https://youtube.com/@adityakumarchoudhary1

## 24/7 Cloud Auto-Sync Setup (GitHub Actions)

This repository includes `.github/workflows/auto-sync-examdak.yml` and the zero-dependency script `scripts/auto_sync.mjs`. Every **20 minutes** (plus manual `workflow_dispatch`), GitHub's cloud servers monitor both public Telegram channels (`@SarkariExam_info` and `@onlineupdatestn`), strip all third-party branding/links, verify official HTTPS `.gov.in` / `.nic.in` / agency links, deduplicate against `data/alerts.json` and `data/sync_state.json`, and automatically update this site.

To enable full **3-way cloud publishing** (Website API + Telegram `@ExamDak` + GitHub Pages):

1. Create a Telegram bot via **@BotFather** (`/newbot`), copy the token, and add that bot as an **Admin** (with *Post Messages* permission) on **@ExamDak**.
2. Go to **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret** and add:
   - `TELEGRAM_BOT_TOKEN` — token from `@BotFather` (enables automatic `@ExamDak` channel posting)
   - `WEBSITE_API_TOKEN` — bearer token for the Lovable website publish endpoint (enables automatic Lovable website sync)
   - Optional: `WEBSITE_API_URL` (defaults to `https://examdak-career-notice-hub.lovable.app/api/public/publish-alert`) and `TELEGRAM_CHAT_ID` (defaults to `@ExamDak`)

> Note: Never commit tokens or `.env`/`.session` files to git. GitHub Actions cron runs approximately every 20 minutes (GitHub may slightly jitter scheduled runs during peak load).

### Optional Reliable Trigger Fallback (`cron-job.org`)

If GitHub's free scheduled cron skips or delays runs, create a free job on **cron-job.org** (every **20 minutes**) to dispatch the workflow directly via the GitHub REST API:

- **Method:** `POST`
- **URL:** `https://api.github.com/repos/adityakumar78675-glitch/examdak/actions/workflows/auto-sync-examdak.yml/dispatches`
- **Headers:**
  - `Accept`: `application/vnd.github+json`
  - `Authorization`: `Bearer <YOUR_FINE_GRAINED_GITHUB_PAT>` *(Actions: Read and write, scoped to `adityakumar78675-glitch/examdak` only)*
  - `X-GitHub-Api-Version`: `2022-11-28`
  - `Content-Type`: `application/json`
  - `User-Agent`: `cron-job-org-examdak`
- **Request Body:**
  ```json
  {"ref":"main"}
  ```
- **Expected Response:** `204 No Content`

## Tech Stack

- Pure static HTML5, CSS3, and vanilla JavaScript (zero build step, zero runtime dependencies, zero backend cost)
- Zero-dependency Node 20+ ESM cloud sync script (`scripts/auto_sync.mjs`)
- Structured public alert feed in `data/alerts.json` and sync state in `data/sync_state.json`
- Shareable hash routes (`#alert/<id>`) with full detail modal, official link verification, Copy Link, and WhatsApp sharing

## Disclaimer

ExamDak is an independent information alert portal, not affiliated with any government agency. Always verify final dates and eligibility on official `.gov.in` / `.nic.in` portals.
