#!/bin/sh
# SAST: Semgrep over the code that ships (.semgrepignore lists what is skipped).
#
#   docker/security/semgrep.sh [output-dir]        (default: docs/security-reports/raw)
#
# Run from the repo root. Uses a local `semgrep` when there is one (CI runs this
# inside the semgrep/semgrep image) and otherwise the pinned Docker image. Writes
# semgrep.json, semgrep.sarif and semgrep.txt, and exits non-zero when there is a
# finding: a real one is fixed, a false positive is marked in the code with a
# `nosemgrep: <rule>` comment that says why (docs/security-reports/SAST-report.md).
set -eu

IMAGE="semgrep/semgrep:1.186.0"
# OWASP Top 10 and general security rules, the languages and frameworks in use,
# secrets, and the Docker / compose / GitHub Actions configuration.
RULESETS="p/default p/owasp-top-ten p/security-audit p/javascript p/typescript p/nodejs p/react p/nextjs p/secrets p/dockerfile p/docker-compose p/github-actions p/insecure-transport"

OUT="${1:-docs/security-reports/raw}"
mkdir -p "$OUT"

configs=""
for r in $RULESETS; do configs="$configs --config $r"; done

if command -v semgrep >/dev/null 2>&1; then
  # shellcheck disable=SC2086
  semgrep scan --metrics=off --disable-version-check $configs \
    --json-output="$OUT/semgrep.json" --sarif-output="$OUT/semgrep.sarif" --text-output="$OUT/semgrep.txt" --error
else
  # Docker Desktop on Windows (Git Bash) needs Windows paths and no path rewriting.
  if pwd -W >/dev/null 2>&1; then repo="$(pwd -W)"; out="$(cd "$OUT" && pwd -W)"; else repo="$(pwd)"; out="$(cd "$OUT" && pwd)"; fi
  # shellcheck disable=SC2086
  MSYS_NO_PATHCONV=1 docker run --rm -v "$repo:/src:ro" -v "$out:/out" -w /src "$IMAGE" \
    semgrep scan --metrics=off --disable-version-check $configs \
    --json-output=/out/semgrep.json --sarif-output=/out/semgrep.sarif --text-output=/out/semgrep.txt --error
fi
