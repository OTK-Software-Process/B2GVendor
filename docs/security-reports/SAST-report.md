# SAST report — B2G Vendor

Static application security testing of the source code, 22/11/2026.

| | |
| :--- | :--- |
| Tools | **Semgrep CE 1.186.0** (run here, and in CI) · **GitHub CodeQL** (`security-extended` queries, in CI) |
| Semgrep rule sets | `p/default`, `p/owasp-top-ten`, `p/security-audit`, `p/javascript`, `p/typescript`, `p/nodejs`, `p/react`, `p/nextjs`, `p/secrets`, `p/dockerfile`, `p/docker-compose`, `p/github-actions`, `p/insecure-transport` — 279 rules |
| Scope | The code that ships: `Backend/src`, `B2GVendor/src`, the Dockerfiles, the compose files, `docker/` configuration and the CI workflows — 299 files. Skipped (`.semgrepignore`): dependencies, build output, test code, the load-test suite (`Backend/perf`), the data-source exploration scripts (`testAPI`), documents |
| Result | **18 findings → 8 real (fixed), 10 false positives (marked in the code with the reason) → 0 findings on the re-run** |
| Re-run | `sh docker/security/semgrep.sh` (from the repo root); CI: `.github/workflows/security-scans.yml` |
| Raw output | `raw/semgrep-initial.json` / `raw/semgrep-initial.txt` (first run), `raw/semgrep.json` (re-run after the fixes) |

## 1. Findings

| # | Rule | Where | Severity | Verdict | Action |
| :- | :--- | :--- | :--- | :--- | :--- |
| 1–7 | `github-actions-mutable-action-tag` | `.github/workflows/ci.yml` lines 57, 58, 78, 79, 103, 104, 116 | Warning | **Real** | Every action pinned to a full commit SHA |
| 8 | `gcm-no-tag-length` | `Backend/src/utils/secretBox.ts:46` | **Error** | **Real** | GCM tag length fixed at 16 bytes; test added |
| 9–18 | `detect-non-literal-regexp` | `adminAccount.service.ts:111`, `adminStaff.service.ts:133`, `adminWork.service.ts:36`, `auditLog.service.ts:104`, `tag.service.ts:60`, `tag.service.ts:318`, `work.service.ts:200`, `thaiSearch.ts:106`, `thaiSearch.ts:107`, `totp.ts:94` | Warning | False positive | `nosemgrep` comment with the reason at each site |

Semgrep also printed six *partial parsing* warnings: its Bash parser does not understand GitHub's
`${{ … }}` expressions in two `ci.yml` steps, a long `RUN … \` line in `docker/edge/Dockerfile`
and three lines of `docker/verify-deployment.sh`. The files were still scanned (99.9 % of lines
parsed); no file was skipped because of them.

## 2. Real findings and their fixes

### 2.1 AES-GCM accepted a shortened authentication tag (Error)

**What:** `decrypt()` in `Backend/src/utils/secretBox.ts` protects the stored authenticator-app
secrets of two-step sign-in (AES-256-GCM). It passed whatever tag was stored to
`decipher.setAuthTag()` without stating the expected length. Node then accepts a tag of any
length from 4 bytes up.

**Shown before the fix:** a genuine encrypted value whose tag was cut to 4, 8 or 12 bytes still
decrypted. With a 4-byte tag a forged ciphertext is accepted after about 2³² tries instead of
2¹²⁸, so anyone able to write to the database could plant a working authenticator secret far more
cheaply (ASVS V11.3, the integrity of an authenticated cipher).

**Fix:** the tag length is now fixed at 16 bytes (128 bits) on both sides
(`authTagLength: 16` for `createCipheriv` and `createDecipheriv`), and `decrypt()` refuses a tag
that is not 16 bytes, or an IV that is not 12 bytes, before decrypting. Values already stored are
unaffected: Node always wrote full 16-byte tags.

**Proof:** the same probe after the fix refuses all three shortened tags. `check:mfa-crypto` has
three new cases (the stored tag is 16 bytes; tags of 4, 8, 12 and 15 bytes are refused; a short
IV is refused) and passes all 52 of its test cases.

### 2.2 GitHub Actions used mutable tags (7 × Warning)

**What:** `ci.yml` referred to `actions/checkout@v4`, `actions/setup-node@v4` and
`actions/upload-artifact@v4`. A tag can be moved by whoever controls the action's repository, so
a compromised action would run in our CI with its permissions (supply chain, ASVS V15.2.4).

**Fix:** every `uses:` is pinned to the full commit SHA of the newest release of the same major
version, with the version in a comment (for example
`actions/checkout@11d5960a… # v4.4.0`). The new `security-scans.yml` is pinned the same way.

## 3. False positives

`detect-non-literal-regexp` warns whenever `new RegExp()` is built from a variable, because an
attacker-controlled pattern could cause catastrophic backtracking (ReDoS). In every flagged place
the variable cannot carry regular-expression syntax:

- **Admin, audit-log and tag searches, and the public search** (`adminAccount`, `adminStaff`,
  `adminWork`, `auditLog`, `tag` line 60, `work` line 200): the text is passed through
  `escapeRegExp()` first, so it matches only literally, and its schema caps it at 200 characters
  (the public search at 200 characters and 8 words).
- **AI tag names** (`tag.service.ts` line 318): escaped the same way and cut to 200 characters.
- **Thai typo-tolerant search** (`thaiSearch.ts` lines 106–107): the pattern is a prefix tree of
  escaped literal characters and a single-character wildcard, with no nested quantifiers, and its
  size is capped (ASVS V1.3.12). This is the design measured in the performance tests.
- **TOTP code check** (`totp.ts` line 94): `digits` is the number constant 6, not input.

Each site now carries a comment giving the reason and a `nosemgrep: <rule>` marker, so the CI scan
reports only new findings.

## 4. CodeQL

`.github/workflows/security-scans.yml` runs CodeQL (JavaScript/TypeScript, `security-extended`
queries, `build-mode: none`) over `Backend/` and `B2GVendor/` on every pull request, every push to
`main`, on demand and every Monday, with the same scope as Semgrep. The repository is public, so
GitHub code scanning is free; results appear under **Security → Code scanning** once the workflow
has run on GitHub. CodeQL needs GitHub's runners or its CLI, so it has not run on this machine;
its first results are to be added to this report after the first push.

## 5. In CI from now on

The `semgrep` job of `security-scans.yml` runs the same `docker/security/semgrep.sh` in the
`semgrep/semgrep:1.186.0` image and **fails on any finding**. Both jobs upload SARIF, so Semgrep
and CodeQL alerts are listed together under Security → Code scanning. A new real finding is fixed;
a new false positive gets a `nosemgrep: <rule>` comment that says why.
