#!/bin/sh
# Installs the hush command for the current user. Read more: @@ORIGIN@@/security
# Nothing runs until the whole file has arrived: everything is in main, called on the last line.
set -eu

main() {
  url="@@ORIGIN@@/cli/hush.cjs"
  sum="@@SHA256@@"
  dir="${HUSH_INSTALL_DIR:-$HOME/.local/bin}"
  # The program keeps its .cjs name: without it, a package.json in a parent folder changes how Node reads the file.
  lib="$HOME/.local/share/hush"

  case "$(uname -s)" in
    Darwin | Linux) ;;
    *) fail "hush runs on macOS and Linux. On Windows, use WSL." ;;
  esac
  command -v node >/dev/null 2>&1 || fail "hush needs Node.js 20 or newer. Get it from https://nodejs.org, then run this again."
  major=$(node -p 'process.versions.node.split(".")[0]')
  [ "$major" -ge 20 ] || fail "hush needs Node.js 20 or newer. You have $(node -v)."

  mkdir -p "$dir" "$lib"
  tmp=$(mktemp "$lib/.hush.XXXXXXXX")
  trap 'rm -f "$tmp"' EXIT
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$tmp" || fail "Couldn't download $url."
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$tmp" "$url" || fail "Couldn't download $url."
  else
    fail "Install curl or wget first."
  fi
  got=$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$tmp")
  [ "$got" = "$sum" ] || fail "The download doesn't match its checksum, so nothing was installed. Try again in a minute."

  chmod 755 "$tmp"
  mv -f "$tmp" "$lib/hush.cjs"
  ln -sf "$lib/hush.cjs" "$dir/hush"
  trap - EXIT
  echo "Installed hush $("$dir/hush" --version) in $dir/hush"

  case ":$PATH:" in
    *":$dir:"*) ;;
    *)
      echo
      echo "Your terminal doesn't look in $dir yet. Add this line to ~/.zshrc or ~/.bashrc, then open a new terminal:"
      echo "  export PATH=\"$dir:\$PATH\""
      ;;
  esac
  echo
  echo "Next: create an API token in hush, then run: hush login"
}

fail() {
  echo "hush: $1" >&2
  exit 1
}

main
