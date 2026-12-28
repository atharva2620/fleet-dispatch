#!/bin/zsh
set -eu
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
cd "${0:A:h}"
mkdir -p evidence
exec > >(tee -a evidence/preview-launch.log) 2>&1
echo "Fleet preview launch $(date)"
cd web
export BACKEND_URL=http://127.0.0.1:4000 HOSTNAME=127.0.0.1 PORT=3107
url="http://$HOSTNAME:$PORT"
ready() {
  curl --noproxy '*' --silent --fail --max-time 2 "$url/api/health" | grep -q '"status":"ok"'
}
if ready; then
  echo "Fleet Dispatch is already running at $url/"
  exit 0
fi
if ! curl --noproxy '*' --silent --show-error --fail --max-time 5 "$BACKEND_URL/health" >/dev/null; then
  echo "Backend unavailable. Starting the interface anyway. Sign-in requires port 4000."
fi
if [[ ! -f .next/standalone/server.js || -n "$(find app components lib public next.config.ts package.json -newer .next/standalone/server.js -print -quit 2>/dev/null)" ]]; then
  if [[ ! -x node_modules/.bin/next ]]; then npm ci; fi
  npm run build
fi
mkdir -p .next/standalone/public .next/standalone/.next/static
cp -R public/. .next/standalone/public/
cp -R .next/static/. .next/standalone/.next/static/
echo "Starting Fleet Dispatch…"
echo "Keep Terminal open. When Next.js reports Ready, visit $url/"
exec node .next/standalone/server.js
