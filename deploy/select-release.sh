#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  echo 'Usage: sh deploy/select-release.sh <absolute-current-link> <absolute-release-directory>' >&2
  exit 64
fi
case "$1" in /*/current) ;; *) echo 'The first argument must be an absolute path ending in /current.' >&2; exit 64 ;; esac
case "$2" in /*) ;; *) echo 'Use an absolute release directory.' >&2; exit 64 ;; esac

current=$1
release_directory=$(cd -P "$2" && pwd -P)
if [ -e "$current" ] && [ ! -L "$current" ]; then
  echo 'The current path already exists and is not a symbolic link.' >&2
  exit 78
fi
if ! IFS= read -r release < "$release_directory/.release-id" ||
   ! printf '%s\n' "$release" | grep -Eq '^([0-9a-f]{40}|[0-9a-f]{64})$'; then
  echo 'The selected directory has no valid release marker.' >&2
  exit 78
fi
for app in application admin business courier; do
  test -s "$release_directory/apps/$app/.next/BUILD_ID" || { echo "Missing build for $app." >&2; exit 78; }
done
test -s "$release_directory/apps/api/dist/main.js" || { echo 'Missing NestJS build.' >&2; exit 78; }

previous=$(readlink "$current" || true)
scratch=$(mktemp -d "$(dirname "$current")/.yespizz-release.XXXXXX")
trap 'rm -f "$scratch/link"; rmdir "$scratch"' EXIT
ln -s "$release_directory" "$scratch/link"
mv -Tf "$scratch/link" "$current"
printf 'Selected %s\n' "$release"
if [ -n "$previous" ]; then printf 'Previous release directory: %s\n' "$previous"; fi
