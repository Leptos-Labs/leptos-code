#!/usr/bin/env bash
# check-release.sh <folder> — fails when install.sh or install.ps1 can ask for a file that the release in this folder
# doesn't have, or when a checksum is wrong. It runs install.sh as each kind of computer, so there is no list to keep.
set -euo pipefail
root=$(cd "$(dirname "$0")/../../.." && pwd) release=$(cd "$1" && pwd)
fake=$(mktemp -d)
trap 'rm -rf -- "$fake"' EXIT

stand_in() { printf '#!/bin/bash\n%s\n' "$2" > "$fake/$1"; chmod +x "$fake/$1"; }
stand_in uname '[[ $1 == -s ]] && echo "$SYSTEM" || echo "$PROCESSOR"'
stand_in grep 'exit "$NO_AVX2"'
stand_in sysctl 'echo "$ROSETTA"'
stand_in curl 'for url; do [[ $url != http* ]] || echo "${url##*/}" >> "$ASKED"; done; : > "${!#}"'
export SYSTEM PROCESSOR NO_AVX2 ROSETTA ASKED=$fake/asked
for SYSTEM in Linux Darwin; do for PROCESSOR in x86_64 amd64 arm64 aarch64; do for NO_AVX2 in 0 1; do for ROSETTA in 0 1; do
  # (it stops at the checksum: what this curl brings is empty)
  PATH=$fake:$PATH LEPTOS_CODE_FROM=http://release LEPTOS_CODE_BIN=$fake/bin /bin/bash "$root/install.sh" >/dev/null 2>&1 || true
done; done; done; done
grep -oE 'leptos-code-[a-z0-9-]+\.zip' "$root/install.ps1" >> "$ASKED"

missing=0
for name in $(LC_ALL=C sort -u "$ASKED"); do
  if [[ ! -s $release/$name ]]; then echo "missing: $name"; missing=1
  elif [[ $name != SHA256SUMS ]] && ! grep -qE "^[0-9a-f]{64} [ *]$name\$" "$release/SHA256SUMS"; then echo "not in SHA256SUMS: $name"; missing=1
  else echo "there: $name"; fi
done
cd "$release"
if command -v sha256sum >/dev/null; then sha256sum -c SHA256SUMS; else shasum -a 256 -c SHA256SUMS; fi
exit $missing
