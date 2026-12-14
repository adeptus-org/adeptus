#!/bin/sh
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
market=$(dirname "$here")
repo=$(CDPATH= cd -- "$market/../.." && pwd)
app=$(mktemp -d "${TMPDIR:-/tmp}/adeptus-market-alchemy.XXXXXX")
archive=$(npm pack --ignore-scripts --silent --pack-destination "$app" "$repo/packages/adeptus")
mv "$app/$archive" "$app/adeptus-core.tgz"
cp "$here/dependencies.json" "$app/package.json"
cp -R "$market/src" "$market/index.html" "$here/"*.ts "$here/"*.mjs "$here"/tsconfig*.json "$here/migrations" "$app/"
mkdir "$app/alchemy"
mv "$app/worker.ts" "$app/alchemy/worker.ts"
printf '%s\n' 'node_modules/' '.alchemy/' 'dist/' > "$app/.gitignore"
(cd "$app" && npm install --no-audit --no-fund >&2)
printf '%s\n' "$app"
