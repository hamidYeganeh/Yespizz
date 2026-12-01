#!/bin/sh
set -eu

if ! IFS= read -r YESPIZZ_RUNNING_RELEASE < .release-id ||
   ! printf '%s\n' "$YESPIZZ_RUNNING_RELEASE" | grep -Eq '^([0-9a-f]{40}|[0-9a-f]{64})$'; then
  echo "Write the deployed Git commit SHA to .release-id before starting staging." >&2
  exit 78
fi
export YESPIZZ_RUNNING_RELEASE

case "${1:-}" in
  api)
    if [ ! -s apps/api/dist/main.js ]; then echo "Missing NestJS build output." >&2; exit 78; fi
    PORT=7038 HOST=127.0.0.1 VERCEL= exec npm run start:prod -w api ;;
  application|admin|business|courier)
    if [ ! -s "apps/$1/.next/BUILD_ID" ]; then echo "Missing Next.js build output for $1." >&2; exit 78; fi
    exec npm run start -w "$1" -- --hostname 127.0.0.1 ;;
  *) echo "Expected application, admin, business, courier or api." >&2; exit 64 ;;
esac
