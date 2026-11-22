# B2G Vendor

A multi-agency Thai government procurement disclosure portal — polls TOR/procurement announcements from real government e-GP/data.go.th sources, AI-tags and summarizes them, tracks status over their lifecycle, and notifies users (in-app + email) about work matching tags they follow. See [SRS.md](SRS.md) for the requirements and the implementation status of each, [docs/ProjectDescription.md](docs/ProjectDescription.md) for the original feature write-up, [docs/Architecture.md](docs/Architecture.md) for how the system is put together, [docs/API.md](docs/API.md) for the REST API reference, and [docs/Security.md](docs/Security.md) / [docs/Deployment.md](docs/Deployment.md) for the security controls and the production deployment.

## Repo layout

```
B2GVendor/    Next.js frontend — public pages (search/home/agencies/work detail) and every admin
              screen (dashboard, ingestion, source config, tags, vendor/admin accounts, audit
              log) are wired to the real Backend; src/lib/mock-data.ts now only holds shared
              types and label tables.
Backend/      Express + TypeScript API + a separate ingestion-worker process. Real e-GP RSS
              polling, data.go.th enrichment, AI tagging/summarization/price extraction
              (OpenRouter or Vertex AI), notifications + email, auth, admin endpoints.
              Backend/perf/ holds the k6 + Lighthouse performance suite.
testAPI/      Exploration scripts for the real government data sources (not part of the shipped app).
docker/       Config for the security services: egress proxy (Squid), log stack (Loki, Alloy,
              Alertmanager and the alert rules), the HTTPS edge (Caddy), MongoDB users,
              secret generation and the deployment check script.
docker-compose.yml        Local stack: mongo, backend, ingestion-worker, frontend, plus proxy,
                          clamav, loki, alloy and alertmanager.
docker-compose.prod.yml   Production overlay: HTTPS edge, MongoDB login + TLS, secrets as files.
.github/workflows/ci.yml  CI: backend tests, frontend lint/build, dependency audit + SBOM.
SRS.md        Software Requirements Specification, with the status of every requirement.
docs/         API.md (every route), Architecture.md, Security.md (connections, crypto, secrets,
              data classes, retention, logging -- the OWASP ASVS documentation), Deployment.md
              (production setup), ProjectDescription.md (original feature write-up), and
              B2GVendor_Security_Project_Document.docx (security project report).
OWASP_ASVS_5.0_B2GVendor_Plan.xlsx   The ASVS 5.0 plan: what we do, its status, and what is done.
```

## Prerequisites

- Node.js 20+
- npm
- Docker Desktop (for MongoDB locally, and for the all-in-one Docker path below)

## Step-by-step setup (local dev, no Docker for the app itself)

This is the fastest path to a fully working stack — real backend, real worker, real frontend — on your own machine.

### 1. Start MongoDB

```bash
docker compose up -d mongo
```

(Or point `MONGODB_URI` in `Backend/.env` at an Atlas connection string instead and skip this step.)

### 2. Install dependencies

```bash
cd Backend && npm install
cd ../B2GVendor && npm install
```

### 3. Configure environment files

```bash
cp Backend/.env.example Backend/.env
cp B2GVendor/.env.example B2GVendor/.env
```

The defaults work out of the box against the local Mongo from step 1 (`Backend/.env`'s `MONGODB_URI=mongodb://mongo:27017/...` — change `mongo` to `localhost` if you're running the Backend directly on your host rather than in Docker: `mongodb://localhost:27017/b2gvendor`). `B2GVendor/.env` already points at `http://localhost:4000/api/v1`, matching the Backend's default port.

**One value you must add: `MFA_ENCRYPTION_KEY`.** Admin and Super Admin accounts have to set up two-step sign-in (an authenticator app, plus recovery codes) before they can use any staff page, and the API refuses to start without the key that encrypts the authenticator secrets. Make one and put it in `Backend/.env`:

```bash
echo "MFA_ENCRYPTION_KEY=$(openssl rand -base64 32)" >> Backend/.env
```

(Or set `MFA_REQUIRED_FOR_STAFF=false` for a development setup with no two-step sign-in for staff. Never do that in production; see [docs/Security.md](docs/Security.md) section 15.)

AI tagging and the software-only filter are **off by default** and only need touching if you want them — see [AI tagging](#ai-tagging-optional) and [Software-only filter](#restricting-ingestion-to-one-topic-optional) below. Email verification during registration and email notifications require SMTP configuration; see [Email delivery](#email-delivery).

### 4. Seed data

```bash
cd Backend

# A superadmin account you can log in with (required — there's no seeded default).
# At first sign-in it is taken to "Account security" to set up its authenticator app.
npm run seed:superadmin -- admin@example.com "Password123" "Admin"

# Government sites + the tag vocabulary (including the "software" filter tag).
npm run seed:all

# Optional: three Admin accounts (Tag Admin, Poll Admin, Poll and Tag Admin), each with a password you choose.
# Like the superadmin, each sets up its authenticator app at first sign-in.
npm run seed:admins -- tag@example.com "<tag-password>" poll@example.com "<poll-password>" tnp@example.com "<poll-tag-password>"
```
> [!NOTE]
> If seed commands not working try change the URI in `.env` in `\Backend` to `mongodb://localhost:27017/b2gvendor` and rerun it.

`seed:all` is idempotent — safe to re-run any time; it skips anything that already exists. See [Seed scripts reference](#seed-scripts-reference) below for what each one does and how to add more real agencies later.

### 5. Start the Backend API

```bash
cd Backend
npm run dev
```

Runs at http://localhost:4000 — check http://localhost:4000/api/v1/tags returns real seeded tags.

### 6. Start the ingestion worker

```bash
cd Backend
npm run dev:worker
```

**This is the process that actually polls.** The API container only ever writes a queue row (a `PollJob`) — this separate process claims it and does the real work: fetch the e-GP RSS feed, download TOR PDFs/ZIPs, extract text, AI-tag/summarize/extract price, save to Mongo, and notify followers. It also runs on its own schedule automatically for every enabled government site (every 24 hours by default; an admin changes the interval — minimum 2 hours — or pauses it under Admin → Data Ingestion → Automatic Schedule) — no manual trigger needed once it's running, though you can also trigger a poll on demand (see step 8).

### 7. Start the frontend

```bash
cd B2GVendor
npm run dev
```

Runs at http://localhost:3000.

### 8. Log in and try it

1. Go to http://localhost:3000/login and sign in with the superadmin account from step 4.
2. Go to **Admin → Data Ingestion** (`/admin/ingestion`) and click **Poll Now** — this is real: it enqueues a job, the worker (step 6) picks it up, and the button unlocks once that job actually finishes (this can take anywhere from a few seconds to a few minutes, depending on how many new items there are and whether AI tagging is on).
3. Go to **Run History** (`/admin/ingestion/runs`) to see the real per-site poll results (fetched/new/updated/failed counts), and click into a run for its detail/log view.
4. Go to **/search** to see the real ingested works, with real filters (status, government site, category, budget).
5. Follow a tag (on a work's detail page, or under Account → Followed Tags) with a second account, then trigger another poll — if a new work matches, you'll get a real in-app notification (Account → Notifications) and a real email attempt (see [Email delivery](#email-delivery) below).

## AI tagging (optional)

Off by default (`AI_TAGGING_ENABLED=false` in `Backend/.env`) — ingestion works fine without it, just with title-only classification (no AI description/tags/price, and the software-only filter can't be used). To turn it on:

```bash
# Backend/.env
AI_TAGGING_ENABLED=true
AI_PROVIDER=openrouter
OPENROUTER_API_KEY=sk-or-v1-...   # from https://openrouter.ai
OPENROUTER_MODEL=qwen/qwen3.5-flash-02-23   # or any other OpenRouter model slug
```

(`AI_PROVIDER=vertexai` is also supported, using `GOOGLE_CLOUD_PROJECT`/`GOOGLE_APPLICATION_CREDENTIALS` instead — see the comments in `Backend/.env.example`.) Restart the worker after changing this.

## Restricting ingestion to one topic (optional)

Customer requirement support: show only works matching a given topic (e.g. "software") on the public site, without discarding everything else from the database. Off by default. To turn it on:

```bash
# Backend/.env (also requires AI_TAGGING_ENABLED=true above)
INGESTION_TOPIC_FILTER_ENABLED=true
```

Then flag which tag(s) count as in-scope (`seed:tags` already creates and flags "บริการพัฒนาระบบซอฟต์แวร์" for this by default — flip it or flag additional/different tags via the admin API):

```bash
curl -X PATCH http://localhost:4000/api/v1/admin/tags/<tagId>/ingestion-filter \
  -H "Content-Type: application/json" -b "<your session cookie>" \
  -d '{"value": true}'
```

A new work is only shown on the public site if the AI's resulting tags include at least one flagged tag; everything else is still saved (visible to an admin via direct DB access), just hidden from `/search` and `/works/:id`. An already-tracked work's later lifecycle updates are never retroactively hidden by this filter, and once a work is marked out-of-scope its documents are never re-downloaded/re-analyzed on later polls.

## Email delivery

Set `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS` in `Backend/.env` to deliver email. New registrations require SMTP so the backend can send a 24-hour email-verification link; an account cannot sign in until that link is used. Instant and daily notification emails are also suppressed for unverified accounts.

## Audit log (developer guide)

Every admin edit is written to an append-only audit log: who did it, what changed (field by field, before and after), and when. Admins review it at **Admin → Audit Log**, and on the dashboard under **Recent Activity**; the API is `GET /api/v1/admin/audit-log` (read-only).

### Audit a new model in one line

Add the model's name — the string you pass to `mongoose.model('Gadget', …)` — to `AUDITED_MODELS` in `Backend/src/audit/registry.ts`:

```ts
export const AUDITED_MODELS: Record<string, AuditRegistration> = {
  // …existing models…
  Gadget: {},
};
```

That is all. Creates, updates and deletes of that model (`save`, `create`, `insertMany`, `updateOne/Many`, `findOneAndUpdate`, `deleteOne/Many`, `findOneAndDelete`, upserts) are now recorded with a diff and the signed-in admin as the actor. The model, your services and the Audit Log page need no change: its filters and before/after viewer are built from the data.

Optional settings go inside the braces:

| Option | What it does |
|---|---|
| `label` | Field (or function) used as the entry's readable name. Default: `email`, then `name`, then `title`. |
| `redact` / `ignore` | Extra fields to mask as `[REDACTED]` / to leave out. |
| `operations` | Record only some of `'create' \| 'update' \| 'delete'`. |
| `fields` | Audit only these top-level fields. Use it for models that other code saves constantly (e.g. `Work`, written by the ingestion worker). |
| `action` | Give an event a readable name, e.g. a status change becomes `account.suspend` instead of `account.update`. |
| `metadata` | Extra context stored on the entry, e.g. tag names for tag ids (may be async). |

### Things to know

- **Secrets never reach the log.** Any field whose name contains `password`, `token`, `hash`, `secret`, `apikey`, `authorization` or `credential` is stored as `[REDACTED]`, on every model.
- **A custom event** that is not a model change (e.g. "password link sent") is one call. Put the target's `role` in `metadata` for events about accounts: entries about admin accounts are visible to Super Admins only.
  ```ts
  await audit.log({ action: 'account.password_link_sent', entity: account, metadata: { role: account.role } });
  ```
- **No duplicate rows:** if you write a custom entry for something an audited model also records, wrap both in `audit.withoutAuto(async () => { … })`. Background work with no signed-in admin can be named with `audit.asSystem('ingestion-worker', fn)`.
- **A failed log write never breaks the action** it describes (it is reported in the server log). Pass `strict: true` to `audit.log()` to get the error instead.
- **Not captured:** `bulkWrite` and raw `Model.collection.*` calls bypass Mongoose hooks. Call `audit.log()` yourself there.
- **Load order matters.** The audit plugin only covers models loaded after it, so `import './audit/install'` must stay the first import of `app.ts` and `worker.ts`. If a registered model is not covered, the server logs an `[audit]` error at startup.
- **Tests:** `npm test -- audit notifications tag-lifecycle` (in `Backend/`) runs `check:audit-core | check:audit-plugin | check:audit-registry | check:audit-api | check:notifications | check:tag-lifecycle` against a throwaway database.
- **Unsubscribe browser test:** from `B2GVendor/`, run `npx playwright install chromium` once, then `npm run test:e2e`. It checks that the Unsubscribe page sends the token from an email link to `POST /account/unsubscribe` without signing in, and that an old `/unsubscribe/<token>` link moves its token behind the `#`.

## Seed scripts reference

Run from `Backend/`:

| Command | What it does |
|---|---|
| `npm run seed:superadmin -- <email> <password> [name]` | Creates (or promotes an existing account to) superadmin. Required — there's no default account. |
| `npm run seed:gov-sites` | Seeds 4 real, live-verified agencies: Office of the Permanent Secretary of MOPH (`2102`), Dept. of Highways (`0806`), Dept. of Health (`2109`) and depa (`1106`). Two test sites are kept in the script, commented out. See the script's header comment for how each `deptId` was verified, and for what's needed to add PEA/EGAT/DGA/BMA (they don't have one simple central code). |
| `npm run seed:tags` | Seeds the real category/method/keyword tag vocabulary (mirrors the frontend's original mock taxonomy), including the software-only filter tag. |
| `npm run seed:all` | Both of the above, in order. Idempotent. |
| `npm run backfill:budgets [-- --dry-run]` | One-off repair for works ingested with no price: re-scans their already-stored TOR PDFs for a labelled ราคากลาง / วงเงินงบประมาณ amount (anchored on "บาท") and fills it in, or records why there's none. Local only — no AI calls — and never overwrites an existing price. Use `--dry-run` to preview. |
| `npm run backfill:html-prices [-- --dry-run] [--retry-failed] [--limit=N]` | One-off catch-up for winner announcements ingested before HTML pages were read: reads each unread announcement page (one request per site's rate; only the exact feed link, e-GP hosts only) and fills in the winning bid, labelled as such. A normal poll does this 40 pages per site at a time; this does all of them in one run. `--dry-run` only counts. In Docker: `docker compose exec backend node dist/scripts/backfillHtmlPrices.js --dry-run`. Run it while no poll is running. Switched off by `EGP_HTML_TOR_ENABLED=false`. |
| `npm run backfill:search-text [-- --dry-run]` | One-time migration that creates normalized search text for existing works. Run from `Backend/` after deploying Thai-aware typo-tolerant search; new or updated works are populated automatically. |
| `npm run backfill:facts [-- --dry-run] [--limit=N]` | One-off catch-up for works ingested before the procurement method (วิธีการจัดซื้อจัดจ้าง), fiscal year (ปีงบประมาณ) and bid deadline were read: assigns the method tag from the title/document, fills the fiscal year (stated, else estimated from the project number and marked as such) and the bid deadline from the already-stored invitation PDFs. Local only — no network, no AI — and uses targeted writes, so it is safe beside a running poll. New works get all three automatically. **PowerShell:** `npm run … -- --dry-run` swallows the flag and runs for real; use `npx tsx src/scripts/backfillProcurementFacts.ts --dry-run`, or in Docker `docker compose exec backend node dist/scripts/backfillProcurementFacts.js --dry-run`. Run it together with `backfill:search-text` when deploying both features (order doesn't matter). |
| `npm run seed:admins -- <tag-email> <tag-password> <poll-email> <poll-password> <poll-tag-email> <poll-tag-password>` | Creates (or updates) three regular Admin accounts, one per permission: **Tag Admin** (`tag:manage`), **Poll Admin** (`poll:manage`) and **Poll and Tag Admin** (`poll&tag:manage`). Never touches a Super Admin. |
| `npm run backfill:status-history [-- --dry-run]` | One-off repair for works written by the older poll, which let an old announcement still in the feed pull a work's status back and added a history entry on every poll: keeps each announcement once, in publication order, and sets the status from the latest one. Works that are already right are not touched. |
| `npm run backfill:tor-file-keys [-- --dry-run]` | **Run once on any database created before 20/11/2026.** Renames TOR files stored under the old 96-bit key to the full SHA-256 key new files get (ASVS V11.4.3) and repoints the works that use them; a file whose bytes no longer match is reported and left alone. In Docker: `docker compose exec backend node dist/scripts/backfillTorFileKeys.js --dry-run`, then again without the flag. |
| `npm run mfa:reset -- <email> "<reason, at least 10 characters>"` | Removes an account's two-step sign-in from the command line: the only way for a **Super Admin** who lost both the authenticator and the recovery codes (the admin panel never changes a Super Admin). Ends the account's sessions, emails the owner and writes the reason to the audit log; a staff account sets up a new factor at its next sign-in. In Docker: `docker compose exec backend node dist/scripts/resetMfa.js <email> "<reason>"`. |

## Quick start (Docker — runs everything together)

```bash
cp .env.example .env
cp Backend/.env.example Backend/.env
cp B2GVendor/.env.example B2GVendor/.env

docker compose up --build
```

- Frontend: http://localhost:3000
- Backend: http://localhost:4000/api/v1 (through the `proxy` gateway; the API container has no port of its own)
- MongoDB: localhost:27017 (local dev only — point `MONGODB_URI` at Atlas for anything real)
- Security alerts: http://127.0.0.1:9093 (Alertmanager)

This starts the app (`mongo`, `backend`, `ingestion-worker`, `frontend`) and its security services: `proxy` (egress filter + API gateway), `clamav` (scans every downloaded TOR file; give Docker at least 3 GB of memory — ClamAV alone uses about 1.5 GB, and its first start downloads ~250 MB of signatures, during which TOR files wait for the next poll), and the log stack `loki` + `alloy` + `alertmanager` (docs/Security.md §13). The worker container is what does real, continuous polling, same as running `npm run dev:worker` manually. If your SMTP provider is not Gmail, add its host to `docker/proxy/allowed-domains.txt`, or mail cannot leave the internal network. Seed data the same way as above, just via `docker compose exec backend npm run seed:all` (and `seed:superadmin`) once the containers are up.

Stop everything with `docker compose down` (add `-v` to also drop the Mongo volume). Ports are configurable via the root `.env` (`FRONTEND_PORT`, `BACKEND_PORT`, `MONGO_PORT`) if any of the defaults are already taken on your machine.

> [!NOTE]
> The backend, worker and frontend images run as an unprivileged user (`node`), not as root. A **new** `tor-storage` volume is set up correctly. If you already have one from an earlier version of these images, hand it over once or the worker cannot save TOR files: `docker compose stop ingestion-worker backend`, then `docker run --rm -v b2gvendor_tor-storage:/data alpine chown -R 1000:1000 /data`, then `docker compose up -d` (the volume is named `<project>_tor-storage`; see `docker volume ls`). Without Docker (`npm run dev`) nothing changes.

## Production deployment

The stack above is for local use: plain HTTP, MongoDB with no login on a published port, secrets in `.env` files. **For a server, add `docker-compose.prod.yml`**, which puts a TLS proxy in front (Let's Encrypt, TLS 1.2/1.3, the website and the API on separate host names, HTTP redirected for the website only), makes MongoDB require a login and TLS with one least-privilege user per service, moves every secret out of `.env` into files from a secret store, and runs the containers without privileges:

```bash
docker/secrets/generate.sh                  # random passwords, MongoDB certificates, the two-step sign-in key
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker/verify-deployment.sh probe --app app.example.com --api api.example.com
```

Step by step, rotation, backups and what was and was not proven: [docs/Deployment.md](docs/Deployment.md). `docker/verify-deployment.sh local` rehearses the whole deployment on one machine, with no public domain.

## Other useful commands

```bash
cd Backend
npm run typecheck     # tsc --noEmit
npm run build         # compile to dist/
npm run start          # run the compiled API
npm run start:worker   # run the compiled worker
```

```bash
cd B2GVendor
npm run lint
npm run build
```

## Tests and CI

```bash
cd Backend
npm test                       # every check:* script, one command; non-zero exit on any failure
npm test -- ingestion tor      # only checks whose name contains "ingestion" or "tor"
npm test -- --list             # what would run
```

`npm test` (`Backend/tests/run-all.ts`) starts a **throwaway MongoDB** — a `mongo:7` container on a random port with its data in RAM, removed afterwards (or the server in `TEST_MONGODB_URI`) — gives each check its own database, and runs every check hermetically: `Backend/.env` is not read, `SMTP_HOST` is empty (no real email can go out; mail tests use an in-memory SMTP server), AI is off, and the e-GP / data.go.th URLs point at a closed port, so nothing reaches a live government site. Needs Docker running, or `TEST_MONGODB_URI`.

CI (`.github/workflows/ci.yml`) runs on every pull request, every push to `main`, on demand, and every Monday at 01:00 UTC (so a new advisory for a package we already ship is noticed): backend typecheck + `npm test` against a Mongo service container; frontend lint, `tsc` and `next build`; and, for both apps, `npm audit --audit-level=high` plus a CycloneDX SBOM kept as a build artifact for 90 days. Make the **`CI passed`** check required in the branch protection rule for `main` (GitHub → Settings → Branches) so a failing PR can't be merged.

Performance and load tests (k6 + Lighthouse, on a seeded 20,000-work data set): see [Backend/perf/README.md](Backend/perf/README.md) — `npm run perf`, `npm run perf:lighthouse`.

Security scans (reports in [docs/security-reports/](docs/security-reports/)):

```bash
sh docker/security/semgrep.sh     # SAST: Semgrep over the shipped code; fails on any finding
bash docker/security/dast.sh      # DAST: OWASP ZAP against a throwaway, offline copy of the stack (about an hour)
```

`.github/workflows/security-scans.yml` runs **CodeQL** (`security-extended`) and the same **Semgrep** scan on every pull request, every push to `main` and weekly, and lists both under GitHub's Security → Code scanning. A false positive is marked in the code with a `nosemgrep: <rule>` comment that says why. All actions in both workflows are pinned to a commit SHA.

### testAPI

Exploration scripts against the real e-GP RSS feed and data.go.th — see [testAPI/readme.md](testAPI/readme.md) for the full command list.

```bash
cd testAPI
npm install
cp .env.example .env   # optional — public reads worked without a key in testing
npm run rss -- 4520101 B0,D0
npm run explore -- orgs
```

## Environment files

Every service has a `.env.example` — copy each to `.env` before running (the real `.env` files are gitignored):

| File | Used by |
|---|---|
| `.env.example` (root) | `docker-compose.yml` — host ports, frontend build arg; and, commented, the production settings of `docker-compose.prod.yml` (`APP_HOST`, `API_HOST`, `ACME_EMAIL`) |
| `Backend/.env.example` | The Express API + worker — Mongo URI, CORS origin, ingestion source URLs, AI provider config, SMTP |
| `Backend/.env.production.example` | The API + worker in production — the same settings with **no secret** in it (secrets are files, see docs/Deployment.md) |
| `B2GVendor/.env.example` | The Next.js frontend — backend API URL |
| `testAPI/.env.example` | The exploration scripts — optional data.go.th API key |

## Tech stack

Next.js (frontend) · Node.js/Express (backend + separate ingestion-worker process) · MongoDB (database) · OpenRouter (Qwen) or Vertex AI (auto-tagging, summarization, price extraction) · Nodemailer (email) · Squid (egress proxy) · ClamAV (antivirus for TOR files) · Grafana Loki, Alloy and Alertmanager (logs and security alerts) · Caddy (HTTPS edge, production)
