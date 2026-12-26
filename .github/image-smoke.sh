#!/usr/bin/env bash
# All probes use the same local image. Only the LINE and web probes bind ports.
set -euo pipefail

tools() {
  docker run --rm --entrypoint sh finalbot:ci -ec 'node --version; yt-dlp --version; ffmpeg -version | head -1; doppler --version'
}

media() {
  docker run --rm --entrypoint sh finalbot:ci -ec '
    ffmpeg -version >/dev/null
    ffprobe -version >/dev/null
    node --test test/fallback-chain.test.js test/ytdlp-stub.test.js
  '
}

# Without a token the bot loads every module and command, then stops at login.
discord() {
  out=$(timeout 60 docker run --rm finalbot:ci 2>&1 || true)
  echo "$out"
  grep -q TokenInvalid <<< "$out"
}

# Placeholder settings: nothing is sent to LINE.
line() {
  docker run -d --name line -p 8787:8787 -e LINE_CHANNEL_SECRET=ci -e LINE_CHANNEL_ACCESS_TOKEN=ci \
    -e LINE_PUBLIC_URL=https://example.com finalbot:ci node line.js
  curl -sS --fail --retry 15 --retry-delay 1 --retry-all-errors http://127.0.0.1:8787/ || { docker logs line; exit 1; }
  docker exec line sh -c 'wget -q -O /dev/null http://127.0.0.1:8787/'
  docker stop line
  docker logs line
  test "$(docker inspect -f '{{.State.ExitCode}}' line)" = 0
}

web() {
  docker run -d --name web -p 8788:8788 finalbot:ci node web.ts
  curl -sS --fail --retry 15 --retry-delay 1 --retry-all-errors http://127.0.0.1:8788/healthz || { docker logs web; exit 1; }
  curl -sS --fail http://127.0.0.1:8788/ | grep -q '/assets/'
  curl -sS --fail http://127.0.0.1:8788/api/me | grep -q '"loginReady":false'
  docker stop web
  docker logs web
  test "$(docker inspect -f '{{.State.ExitCode}}' web)" = 0
}

compose() {
  for file in compose.coolify.yaml compose.nas.yaml; do
    DOPPLER_TOKEN=ci CLOUDFLARE_TUNNEL_TOKEN=ci docker compose -f "$file" config -q
  done
  docker compose --profile web --profile line --profile xhs config -q
  docker run --rm --entrypoint sh finalbot:ci -ec 'touch /tmp/finalbot-ready; find /tmp/finalbot-ready -mmin -2 | grep -q .; touch -d "2020-01-01 00:00" /tmp/finalbot-ready; ! (find /tmp/finalbot-ready -mmin -2 | grep -q .)'
}

# Wait for every probe, even when one fails. A bare wait would hide failures.
declare -A probes
for probe in tools media discord line web compose; do
  "$probe" &
  probes[$probe]=$!
done

status=0
for probe in "${!probes[@]}"; do
  if ! wait "${probes[$probe]}"; then
    echo "::error::Image check failed ($probe)"
    status=1
  fi
done
exit "$status"
