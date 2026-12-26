# The statistics web page (web/): only the finished files end up in the image below.
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web .
RUN npm run build

FROM node:22-alpine

ENV NODE_ENV=production

# yt-dlp downloads TikTok videos; curl-cffi lets it impersonate a browser so TikTok doesn't block it.
# ffmpeg compresses videos over Discord's upload limit.
RUN apk add --no-cache python3 py3-pip ffmpeg
# Use the small release manifest only as a cache key. Release note edits shouldn't rerun pip and npm.
ADD https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS /tmp/yt-dlp-release.txt
RUN pip install --no-cache-dir --break-system-packages "yt-dlp[default,curl-cffi]"

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node . .
COPY --from=web --chown=node:node /web/dist ./web/dist
# Persistent state (dynamic voice channels); compose mounts a volume here.
RUN mkdir -p /app/data && chown node:node /app/data

# Secrets come from Doppler at start when DOPPLER_TOKEN (a config-scoped service token) is
# set; without it the container uses its plain environment (env_file in the dev compose files).
COPY --from=dopplerhq/cli:3 /bin/doppler /usr/local/bin/doppler

USER node

ENTRYPOINT ["/bin/sh", "-c", "if [ -n \"$DOPPLER_TOKEN\" ]; then exec doppler run -- \"$@\"; else exec \"$@\"; fi", "--"]
CMD ["node", "index.js"]
