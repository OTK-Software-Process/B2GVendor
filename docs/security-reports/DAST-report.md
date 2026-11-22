# DAST report — B2G Vendor

Dynamic application security testing of the running application with OWASP ZAP, 22/11/2026.

| | |
| :--- | :--- |
| Tool | **OWASP ZAP 2.17.0** (`zaproxy/zap-stable:2.17.0`), Automation Framework, default active-scan policy |
| Target | A throwaway copy of the stack (compose project `b2gdast`, `docker/security/docker-compose.dast.yml`): API, website and MongoDB in **production mode**, its own database, **no route to the internet** (no email, AI, breached-password service or government sites). ZAP runs on the stack's internal network |
| Data | The perf data set: 7 sites, ~70 tags, 3,000 works, 40 vendors, 3 Admins, a Super Admin |
| Authentication | A signed-in Super Admin session, added to every API request with an allowed `Origin` (ZAP replacer), so the scan gets past sign-in and the CSRF check and reaches the handlers. Staff two-step sign-in is off in this copy only |
| Coverage | **Every API route** (88 requests with sample bodies; there is no OpenAPI file, and an API cannot be found by crawling) and the **website** (209 URLs found by the spider); passive scan of all traffic; active scan of the API (22 min) and the website (3 min). `POST /auth/logout` is excluded, so the scan does not end its own session |
| Result | First scan: 11 alert types → **3 real issues, all fixed** → re-scan: **no real issue left**; the remaining alerts are false positives or accepted, documented risks |
| Re-run | `bash docker/security/dast.sh` from the repo root (about 30–40 minutes; removes the throwaway stack afterwards) |
| Raw output | `raw/zap-initial.html/.json/.md` (first scan), `raw/zap-report.html/.json/.md` (re-scan after the fixes), `raw/zap-run.log` |

## 1. Alerts

| Alert | Risk (confidence) | Where | First scan | Re-scan | Verdict |
| :--- | :--- | :--- | :-: | :-: | :--- |
| Path Traversal | High (Low) | API `PATCH /admin/tags/:id`, field `name` | 1 | 1 | False positive (§3) |
| CSP: `style-src 'unsafe-inline'` | Medium (High) | Website, every page | 5 | 5 | Accepted risk (§4) |
| Absence of Anti-CSRF Tokens | Medium (Low) | Website `/login`, `/register`, `/forgot-password` | – | 5 | False positive (§3); appeared because of fix 2.3 |
| Application Error Disclosure | Low (Medium) | API `POST /auth/forgot-password`, three `/admin/data-go-th/*` routes | 4 | – | **Real — fixed (§2.1, §2.2)** |
| Cross Site Scripting Weakness (Persistent in JSON Response) | Low (Low) | API `GET /admin/audit-log` | 2 | 2 | False positive (§3) |
| CSP: Notices (`report-uri` is deprecated) | Low (High) | Website | 5 | 5 | Accepted (§4) |
| Information Disclosure — Sensitive Information in URL | Informational | Website `/login?email=…&password=…`, `/forgot-password?email=…` | 3 | – | **Real — fixed (§2.3)** |
| GET for POST | Informational | Website `/login`, `/register`, `/forgot-password` | – | 3 | False positive (§3) |
| Authentication Request Identified | Informational | API `POST /auth/login`, website `/login` | 2 | 2 | Information only |
| Modern Web Application | Informational | Website | 5 | 5 | Information only |
| User Agent Fuzzer | Informational | API and website | 6 | 6 | Information only |

By risk, alert types: first scan 1 High, 1 Medium, 3 Low, 6 Informational; re-scan 1 High, 2 Medium,
2 Low, 6 Informational — none of them a real issue.

**Not raised at all**, although the default scan rules test for them: SQL, NoSQL and OS command
injection, cross-site scripting in HTML, open redirects, a missing `X-Content-Type-Options` or
anti-framing header, insecure cookie flags, directory listing, and — after the fixes — any server
error. (HSTS is not judged here: ZAP checks it only on HTTPS, and TLS is covered by the deployment
rehearsal.)

## 2. Real issues and their fixes

### 2.1 `forgot-password` revealed whether an account exists while mail was failing

**Seen as:** `500 Internal Server Error` from `POST /auth/forgot-password`. In the scan every
request got it, because the copy has no mail server. Reading the code behind it showed a real
leak in the normal setup: the account was looked up first, and only for an **existing** account
was an email sent; when sending failed the answer was 500, while an unknown address still got the
usual 200. With the mail server down, the two answers told an attacker which addresses have an
account (ASVS V6.3.8).

**Fix** (`Backend/src/services/account.service.ts`): a failed send is logged, the reset token is
withdrawn, and the visitor gets exactly the answer an unknown address gets. When no mail server is
configured at all, every request gets the same `503 Service Unavailable` instead of a 500.
**Test:** `check:password-reset` makes the test mail server reject the email and checks that the
answer is byte-for-byte the one an unknown address gets and that no token is left;
`check:admin-accounts` now expects 503 for both a known and an unknown address without SMTP.

### 2.2 The data.go.th admin routes answered 500 when data.go.th could not be reached

**Seen as:** `500 Internal Server Error` from `/admin/data-go-th/search`, `/packages/:id` and
`/datastore/:id` (the copy has no internet). An outside service failing is not a fault of this
server, and a 500 hides what happened.

**Fix** (`Backend/src/controllers/dataGoThDiscovery.controller.ts`): an error from data.go.th is
logged and answered `503` with a plain message ("data.go.th could not be reached or returned an
error"); errors of the application's own pass through unchanged. The body never carried details
(production answers 500 with "Something went wrong."), so nothing had leaked.

### 2.3 A password could end up in the URL

**Seen as:** the spider, which does not run JavaScript, submitted the sign-in form as
`GET /login?email=zaproxy@example.com&password=ZAP`. The forms had no `method`, so the browser
default is GET: a user who pressed the button before the page's JavaScript had loaded would have
sent the password in the address — into the browser history, and into the logs of Cloudflare or
any other proxy on the way (ASVS V14.2.1).

**Fix:** every `<form>` in the website (14 forms: sign-in, two-step code, sign-up, forgotten and
reset password, change password, the four two-step settings forms, profile, notification settings,
the poll schedule and the two-step reset dialog) now has `method="post"`. The JavaScript handler
still cancels the browser submit and calls the API, so nothing else changes. **Re-scan:** the alert
is gone.

## 3. False positives

- **Path Traversal** (low confidence): ZAP set the tag's `name` to the tag's own id and compared the
  answers; the evidence is empty. Renaming a tag only writes text to MongoDB — the tag code never
  touches the file system (the only file served by the application is a TOR PDF, looked up by its
  SHA-256 key, and ZAP raised nothing there).
- **XSS in a JSON response** (low confidence): the scan stored `<script>alert(1);</script>` as a
  government-site name, and the audit log returns it inside JSON. The API answers
  `application/json` with `X-Content-Type-Options: nosniff`, so no browser runs it, and the website
  shows it through React, which renders it as text (no `dangerouslySetInnerHTML` anywhere, ASVS
  V1.2.1, V3.2.2).
- **Absence of Anti-CSRF Tokens** and **GET for POST**: both appeared on the re-scan *because* the
  forms now say `method="post"`. Those forms never send anything to the website server: the page's
  JavaScript cancels the submit and calls the API with JSON. A browser that posted the form without
  JavaScript would only get the page again. Cross-site request forgery is stopped at the API, which
  refuses a state-changing request without an allowed `Origin` / `Sec-Fetch-Site` or with a body
  that is not JSON, and whose session cookie is `SameSite=Lax` (ASVS V3.5.1–V3.5.3, `check:csrf`).
  The scan itself needed a replacer rule adding an allowed `Origin` to reach the API's handlers.

## 4. Accepted risks

- **`style-src 'unsafe-inline'`**: React's inline `style` attributes cannot carry a nonce, so inline
  styles are allowed. Scripts are not: `script-src` admits only the per-request nonce
  (`'strict-dynamic'`), with `object-src 'none'` and `base-uri 'none'`. CSS cannot run code, and
  HTML injection — the way an attacker would add styles — is already prevented by React's escaping.
- **`report-uri` is deprecated**: deliberate. With `report-to` present, Chromium ignored `report-uri`
  and its Reporting API never delivered the reports (found and fixed in the production-mode test),
  so the site uses `report-uri` only, which every current browser still honours.

## 5. Limits of this scan

- **Offline copy:** anything needing the internet answers 503 (sign-up and password change need the
  breached-password service; email cannot be sent), so ZAP did not reach the code after those steps.
- **Rate limits stay on** for sign-in (10 per 15 minutes), sign-up and password reset (5 per hour):
  after those, ZAP got `429` — the protection working, but it also limits how far those endpoints
  were fuzzed. The search and Poll Now limits were lifted for the scan.
- **One identity:** ZAP scanned as a Super Admin. It does not test whether one user can reach
  another's data; that is covered by the automated checks (`check:admin-guard`,
  `check:admin-permissions`, `check:follow-tags` and others).
- **HTTP inside the network:** TLS is tested separately by the deployment rehearsal
  (`docker/verify-deployment.sh`).
- **No AJAX spider:** the public pages are rendered on the server, so the plain spider sees their
  links; the account and admin screens were reached through the API requests instead.
