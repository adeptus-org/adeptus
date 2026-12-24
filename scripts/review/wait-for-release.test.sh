#!/usr/bin/env bash
set -eu

cd "$(dirname "$0")"
sleep() { :; }
npm() { echo 0.7.1; }
export -f sleep npm
if bash wait-for-release.sh v0.7.0 >/dev/null 2>&1; then
  echo 'An old tag must not replace newer docs' >&2
  exit 1
fi

# Give each registry read the next response, with no real delay or network.
npm() { read -r version && echo "$version"; }
export -f npm
bash wait-for-release.sh v0.7.2 <<'VERSIONS'
0.7.1
0.7.1
0.7.2
VERSIONS
