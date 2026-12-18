<p align="center"><img src="public/logo.svg" alt="Qodora DevForge logo" width="120"></p>

# Qodora DevForge 1.0.0

**One AI workspace to code, chat, build and ship.**
By Qodora Software Solution Service Ltd., Dhaka.

![Node](https://img.shields.io/badge/Node.js-18%2B-339933)
![Dependencies](https://img.shields.io/badge/dependencies-zero-blue)
![Tests](https://img.shields.io/badge/tests-20%20passing-brightgreen)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)

**Live demo:** https://qodora-devforge.up.railway.app

DevForge is a complete, self-hostable AI development service: marketing site,
coding agent with approve-before-apply diffs and undo, persistent chat,
website builder with live publishing, personal assistant (tasks / reminders /
notes / webhooks / daily brief), plans + daily model-hours usage + ads +
referral rewards, integrations + MCP registry, admin panel, REST API with
API keys, and a `devforge` CLI.

**Zero external dependencies** — Node.js 18+ built-ins only, so it runs on a
Windows PC without `npm install` failures.

## Honest AI model

DevForge does **not** provide free frontier models and never fakes AI answers.
AI runs through a provider **you** connect per account:

- **Ollama (free, local)** — runs on your own PC
- **OpenRouter** — one key, many models
- **Any OpenAI-compatible API** — base URL + key + model

Without a provider, everything non-AI still fully works (projects, editor,
builder starters, publishing, tasks, admin, ads, usage), and chat/agent show
exactly how to connect one.

## Windows quick start (Devil's PC)

1. Install Node.js 18+ from https://nodejs.org (LTS).
2. Unzip `QodoraDevForge-1.0.0.zip` anywhere, e.g. `D:\qodora-devforge`.
3. Double-click **`run.bat`** — browser opens at http://localhost:3000
   (or run `node server.js` in a terminal).
4. Create your account (Start free). First admin: either set
   `ADMIN_EMAIL` / `ADMIN_PASSWORD` environment variables before first run,
   or `POST /api/setup` once while no admin exists.
5. Optional demo data: `node seed.js` creates a demo user, sample project,
   published sample site, sample ad and community post.
   **Demo login: `demo@devforge.local` / `demo12345`** — change or delete this
   account before any production/public use.

### Connect free local AI (Ollama)

1. Install Ollama from https://ollama.com
2. In a terminal: `ollama pull qwen2.5-coder`
3. In DevForge: **Settings → AI Provider → Ollama (local, free)** preset
   (base URL `http://localhost:11434/v1`, model `qwen2.5-coder`, no key).
4. Click **Test connection**, then use Chat / Code agent / Builder AI edit.

> If DevForge is hosted on a remote server, `localhost` means that server —
> run DevForge locally for local Ollama, or use OpenRouter/an API key remotely.

### Connect OpenRouter / OpenAI-compatible

Settings → AI Provider → choose preset → paste API key → set the exact model
name → Save → Test connection. Keys are AES-256-GCM encrypted with
`SERVER_SECRET`, masked in the UI, and never sent back to the browser.

## CLI

```bat
npm install -g .
devforge --help
devforge login --server http://localhost:3000 --key df_...   (key from Settings → API keys)
devforge whoami
devforge usage
devforge init my-app
cd my-app
devforge agent "add a contact page"     :: review changes, approve y/n, snapshot saved
devforge undo
devforge run npm test
devforge publish .\my-site --slug my-site
devforge sites
```

Without global install, `devforge.bat` in this folder works the same way.

## Features

- **Marketing**: `/`, `/code`, `/chat`, `/build`, `/assistant`, `/plans`,
  `/free`, `/enterprise`, `/students`, `/advertisers`, `/docs`,
  `/integrations`, `/community` (real DB posts), `/trust`, `/privacy`,
  `/terms`. Live stats come from the real database.
- **Auth**: scrypt passwords, httpOnly session cookie (7-day expiry),
  password policy, login/register rate limiting, security headers,
  SameSite + origin-check CSRF protection.
- **Code agent**: projects CRUD, file tree/editor (create/edit/delete/rename,
  traversal-guarded, size limits), agent prompt → structured JSON actions →
  preview → Approve/Reject → apply with snapshot → Undo. Run panel with
  allowlist (`node`, `npm test/run`, `python`, `git status/diff/log`, `ls`),
  no shell chaining, timeouts. Planner/Explorer/Editor/Reviewer run log.
  GitHub public-repo import.
- **Chat**: persistent sessions CRUD, model picker (admin catalog + your
  provider model), per-request usage metering, clear no-provider errors.
- **Builder**: landing / portfolio / shop / dashboard / restaurant / school
  starters (real files, no AI needed), AI generate/edit with a provider,
  publish to live `/sites/<slug>/`, unpublish, slug validation, free plan
  max **6 published sites** enforced, zip download (built-in zip writer).
- **Forge Assistant**: tasks, reminders with overdue highlighting, notes,
  daily brief, background job log, webhook registry with test ping + logging.
- **Plans/usage/ads/rewards**: Free $0 (ad-supported), Starter $8, Plus $25,
  Pro $60/mo (~22% yearly discount), Enterprise $25/seat — admin-editable.
  Daily model-hours pool with UTC-midnight reset, model multipliers, usage
  ledger. Upgrade creates an order/invoice; admin activates after payment
  (bank/mobile banking, or Stripe once the operator adds keys — no fake
  checkout). Referral codes grant +0.5 bonus hours to both sides. Admin ad
  campaigns with weight, impression + click tracking; labelled "Ad" slot in
  the app sidebar/waiting area, never in code. Advertiser/enterprise/student
  enquiry forms stored for admin.
- **Integrations**: GitHub, Google, Slack, Notion, Linear, Vercel, Supabase,
  Stripe, custom MCP — honest token/webhook connections (encrypted tokens),
  MCP server registry with JSON-RPC initialize ping. No fake OAuth.
- **Admin**: stats, users (plan/disable), model catalog, plans, ads,
  orders activation, enquiries, community moderation, audit log.
- **API**: Bearer API keys (hashed at rest, shown once, revocable) for
  me/usage/projects/chat/agent/publish — used by the CLI.
- **PWA**: installable web app manifest (Add to Home Screen / Install app).

## Deployment (VPS / Render / Railway)

```bash
cp .env.example .env   # set SERVER_SECRET (long random), ADMIN_EMAIL/PASSWORD
docker compose up -d   # or: PORT=3000 node server.js behind your reverse proxy
```

Put it behind HTTPS (Caddy/Nginx/Cloudflare) in production. Back up the
`data/` folder — it holds the JSON database, projects and sites.

## Architecture

- `server.js` — zero-dependency HTTP server: marketing pages, REST API,
  auth, agent pipeline, builder/publishing, admin. Storage layer is isolated
  at the top of the file for a future Postgres migration.
- `lib/util.js` — scrypt, AES-256-GCM, path safety, CRC32 zip writer.
- `public/` — original logo/favicon, CSS, app SPA, PWA manifest.
- `cli/devforge.js` — the `devforge` CLI.
- `data/` (gitignored) — `db.json` (atomic writes) + per-user project/site
  folders.
- `test/` — `node --test` suite with a local mock OpenAI-compatible provider
  proving chat + agent + builder + CLI end-to-end. Run: `npm test`.

## Security notes

- Set `SERVER_SECRET` in production; the dev fallback logs a loud warning.
- Provider/integration tokens are AES-256-GCM encrypted; API keys are
  SHA-256 hashed; passwords are scrypt hashed.
- Command runner is allowlisted with no shell; agent file paths are
  validated; project access is traversal-guarded.
- Change/delete the seeded demo account before going public.

## Honest limits (v1)

- AI requires your provider key or local Ollama — no bundled free models.
- Single-node file-backed JSON database (fine for one server / small team;
  Postgres migration path documented in `server.js`).
- No native iOS/Android/Desktop binary in v1 — installable PWA + web + CLI.
- Payments are manual-activation (order record + admin activation); Stripe
  needs the operator's keys and webhook wiring.
- Integrations are token/webhook based, not one-click OAuth.
- Chat responses are non-streaming in v1 (typing indicator shown).

## Roadmap

Streaming chat (SSE), Postgres storage, team workspaces, OAuth integrations,
Stripe checkout + webhooks, Electron desktop shell, scheduled assistant jobs.

## License

See `LICENSE` — © 2026 Qodora Software Solution Service Ltd.
