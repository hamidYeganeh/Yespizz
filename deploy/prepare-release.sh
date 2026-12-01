#!/bin/sh
set -eu

cd "$(git rev-parse --show-toplevel)"
if [ -e .release-id ] || [ -n "$(git status --porcelain --untracked-files=normal)" ]; then
  echo "Prepare staging from a clean checkout in a new release directory." >&2
  exit 78
fi
if [ "${NEXT_PUBLIC_YESPIZ_OFFLINE:-0}" != 0 ]; then
  echo "Disable offline mode before building a staging release." >&2
  exit 78
fi

release="$(git rev-parse HEAD)"
npm ci
NEXT_PUBLIC_YESPIZ_OFFLINE=0 npm run build --workspaces --if-present
for app in application admin business courier; do
  if [ ! -s "apps/$app/.next/BUILD_ID" ]; then
    echo "Missing Next.js build output for $app." >&2
    exit 78
  fi
done
if [ ! -s apps/api/dist/main.js ]; then
  echo "Missing NestJS build output." >&2
  exit 78
fi
if [ "$(git rev-parse HEAD)" != "$release" ] || [ -n "$(git status --porcelain --untracked-files=normal)" ]; then
  echo "The source checkout changed during the release build." >&2
  exit 78
fi
(set -C; printf '%s\n' "$release" > .release-id)
printf 'Prepared staging release %s\n' "$release"
