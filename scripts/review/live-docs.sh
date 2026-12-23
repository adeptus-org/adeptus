#!/usr/bin/env bash
set -euo pipefail

origin=${1:?Expected the site origin}
tag=${2:?Expected the release tag}
version=${tag#v}

check_site() {
  local page guide package
  page=$(curl -fsSL "$origin/") || return 1
  [[ $page == *"class=\"version\">$tag</span>"* ]] || return 1
  guide=$(curl -fsSL "$origin/llms.txt") || return 1
  [[ $guide == *"Documentation for version $version."* ]] || return 1
  for package in core ui devtools; do
    curl -fsSL "$origin/downloads/adeptus-$package-$version.tgz" |
      cmp - "website/dist/downloads/adeptus-$package-$version.tgz" || return 1
  done
}

for attempt in {1..12}; do
  if check_site; then
    echo "Verified $tag at $origin"
    exit 0
  fi
  sleep 5
done
echo "Expected $tag at $origin with matching documentation and archives" >&2
exit 1
