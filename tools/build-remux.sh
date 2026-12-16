#!/bin/sh
# Rebuilds ../remux.js from remux.src.mjs: Mediabunny's parts that it uses, bundled and minified with esbuild.
# Needs Node and npm; everything is fetched into a temporary folder and removed afterwards.
set -e
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp tools/remux.src.mjs "$tmp/"
(cd "$tmp" && npm init -y >/dev/null && npm install --silent --no-audit --no-fund mediabunny@1.66.8 esbuild@0.28.2)
"$tmp/node_modules/.bin/esbuild" "$tmp/remux.src.mjs" --bundle --format=esm --minify --target=safari15 \
  --legal-comments=eof --log-level=warning \
  --banner:js="/* Study Player remux.js, built from tools/remux.src.mjs by tools/build-remux.sh. Includes Mediabunny 1.66.8 (https://github.com/Vanilagy/mediabunny), MPL-2.0; its source is the npm package mediabunny@1.66.8. */" \
  --outfile=remux.js
ls -l remux.js
