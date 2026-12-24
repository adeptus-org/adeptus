#!/usr/bin/env bash
set -eu

# npm can acknowledge publication before global registry reads see the new tag.
tag=${1:?Expected the release tag}
for attempt in {1..21}; do
  if latest=$(npm view @adeptus/core@latest version --prefer-online --fetch-retries=0 --fetch-timeout=5000) && [[ v$latest == "$tag" ]]; then
    echo "npm latest matches $tag"
    exit 0
  fi
  echo "Waiting for $tag: npm latest is ${latest:-unavailable} ($attempt/21)"
  if (( attempt < 21 )); then sleep 15; fi
done
echo "Refusing to deploy $tag because it does not match npm latest" >&2
exit 1
