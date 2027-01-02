#!/usr/bin/env bash
# Installs Leptos Code, or updates it to the newest version. No administrator rights needed.
#   curl -fsSL https://leptos.nl/install.sh | bash
# LEPTOS_CODE_BIN   another folder than ~/.local/bin
# LEPTOS_CODE_FROM  another release, like https://github.com/Leptos-Labs/leptos-code/releases/download/v0.1.0
set -euo pipefail

die() { printf 'leptos-code: %s\n' "$*" >&2; exit 1; }

# (a function, so that a download of this script that was cut off runs nothing)
main() {
  local from=${LEPTOS_CODE_FROM:-https://github.com/Leptos-Labs/leptos-code/releases/latest/download}
  local bin=${LEPTOS_CODE_BIN:-$HOME/.local/bin} os arch name want got rc
  case $(uname -s) in
    Linux) os=linux;;
    Darwin) os=darwin;;
    MINGW*|MSYS*|CYGWIN*) die "this one is for Linux and macOS. On Windows, paste this in PowerShell: irm https://leptos.nl/install.ps1 | iex";;
    *) die "there is no build for $(uname -s), only for Linux, macOS and Windows";;
  esac
  case $(uname -m) in
    x86_64|amd64) arch=x64;;
    arm64|aarch64) arch=arm64;;
    *) die "there is no build for a $(uname -m) processor";;
  esac
  if [[ $os == linux ]]; then
    ! compgen -G '/lib/ld-musl-*' >/dev/null || [[ -e /lib64/ld-linux-x86-64.so.2 || -e /lib/ld-linux-aarch64.so.1 ]] ||
      die "there is no build for a Linux with musl, like Alpine"
    # (processors from before about 2013)
    [[ $arch != x64 ]] || grep -qw avx2 /proc/cpuinfo || arch=x64-baseline
  elif [[ $arch == x64 && $(sysctl -in hw.optional.arm64) == 1 ]]; then
    arch=arm64 # a terminal under Rosetta says x86_64
  fi
  name=leptos-code-$os-$arch.tar.gz

  mkdir -p "$bin"
  tmp=$(mktemp -d "$bin/.leptos-code.XXXXXX") # not local: the trap runs after main
  trap 'rm -rf -- "$tmp"' EXIT
  printf 'Downloading %s\n' "$name"
  curl -fL --progress-bar "$from/$name" -o "$tmp/$name" || die "couldn't download $from/$name"
  curl -fsSL "$from/SHA256SUMS" -o "$tmp/sums" || die "couldn't download $from/SHA256SUMS"
  want=$(awk -v n="$name" '$2 == n { print $1 }' "$tmp/sums")
  if command -v sha256sum >/dev/null; then got=$(sha256sum "$tmp/$name"); else got=$(shasum -a 256 "$tmp/$name"); fi
  [[ -n $want && ${got%% *} == "$want" ]] || die "the download is damaged (its checksum is wrong), so nothing was installed"
  tar -xzf "$tmp/$name" -C "$tmp"
  [[ -e $tmp/leptos ]] || mv -- "$tmp/leptos-code" "$tmp/leptos" # (its name in v0.1.0)
  got=$("$tmp/leptos" --version) || die "it doesn't run on this computer, so nothing was installed"
  mv -f -- "$tmp/leptos" "$bin/leptos"
  [[ ! -e $bin/leptos-code ]] || ln -sf leptos "$bin/leptos-code" # (who knows it by that name keeps it)

  printf 'Installed %s in %s\n' "$got" "$bin"
  if [[ :$PATH: != *":$bin:"* ]]; then
    case ${SHELL##*/} in zsh) rc=.zshrc;; bash) rc=.bashrc;; *) rc=.profile;; esac
    printf '\n%s is not in your PATH yet. Add it, then open a new terminal:\n  echo '\''export PATH="%s:$PATH"'\'' >> ~/%s\n' "$bin" "$bin" "$rc"
  fi
  printf '\nStart it in the folder of a project with: leptos\nThe first time, /login asks where your models come from: a Leptos, or your own API key.\n'
}

main
