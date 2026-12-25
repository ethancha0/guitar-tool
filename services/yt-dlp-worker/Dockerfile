# yt-dlp standalone Linux build (no Python runtime needed) + ffmpeg/ffprobe.
FROM node:22-bookworm-slim

# "latest" is also what lets the worker keep yt-dlp up to date by itself. Pin a release to
# stay on it:
#   docker build --build-arg YT_DLP_VERSION=2026.12.12 .
ARG YT_DLP_VERSION=latest

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
  if [ "$YT_DLP_VERSION" = "latest" ]; then \
    url="https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux"; \
  else \
    url="https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}/yt-dlp_linux"; \
  fi; \
  curl -fsSL "$url" -o /usr/local/bin/yt-dlp; \
  chmod 755 /usr/local/bin/yt-dlp; \
  /usr/local/bin/yt-dlp --version

WORKDIR /app
COPY package.json ./
COPY *.mjs ./

ENV NODE_ENV=production
ENV PORT=8080
ENV YT_DLP_VERSION=$YT_DLP_VERSION
ENV YT_DLP_PATH=/usr/local/bin/yt-dlp
EXPOSE 8080

USER node
CMD ["node", "server.mjs"]
