#!/bin/sh
set -eu

spike=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
market=$(dirname "$spike")
repo=$(CDPATH= cd -- "$market/../.." && pwd)
app=$(mktemp -d "${TMPDIR:-/tmp}/adeptus-market-alchemy.XXXXXX")
archive=$(npm pack --ignore-scripts --silent --pack-destination "$app" "$repo/packages/adeptus")
mv "$app/$archive" "$app/adeptus-core.tgz"
cp "$spike/dependencies.json" "$app/package.json"
cp -R "$market/src" "$market/index.html" "$spike/"*.ts "$spike/"*.mjs "$spike"/tsconfig*.json "$spike/migrations" "$app/"
mkdir "$app/alchemy-spike"
mv "$app/worker.ts" "$app/alchemy-spike/worker.ts"
printf '%s\n' 'node_modules/' '.alchemy/' 'dist/' > "$app/.gitignore"
(cd "$app" && npm install --no-audit --no-fund >&2)
printf '%s\n' "$app"
