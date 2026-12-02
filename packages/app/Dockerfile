FROM node:18.17.1-alpine AS base-stage
ENV NODE_ENV=production

WORKDIR /usr/src/app
RUN apk add --update python3 make g++ && rm -rf /var/cache/apk/*

COPY --chown=node:node .npmrc .npmrc
COPY --chown=node:node lerna.json ./
COPY --chown=node:node package*.json ./
COPY --chown=node:node ./packages/app/package*.json ./packages/app/
RUN npm ci --ignore-scripts && npm cache clean --force
COPY --chown=node:node ./packages/app/. ./packages/app
RUN rm -f .npmrc

FROM base-stage AS development-stage
ENV NODE_ENV=development
COPY --chown=node:node .npmrc .npmrc
RUN npm ci
RUN rm -f .npmrc

FROM development-stage AS build-stage
ARG VITE_VERSION=
ENV VITE_VERSION=$VITE_VERSION
ARG VITE_APP_ENVIRONMENT=default
ENV VITE_APP_ENVIRONMENT=$VITE_APP_ENVIRONMENT
ARG VITE_DISCORD_URL=
ENV VITE_DISCORD_URL=$VITE_DISCORD_URL
RUN npm run build

FROM nginx:alpine AS production-stage
ENV PORT=3010
# CSP_ENFORCE=true sends the policy as Content-Security-Policy; otherwise it is report-only.
ENV CSP_ENFORCE=false
# Keep the legacy policy env var name for existing deployment overrides.
ENV CSP_REPORT_ONLY="default-src 'self'; child-src 'self' blob:; script-src 'self' 'unsafe-eval' blob: https://static.cloudflareinsights.com; connect-src 'self' https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.zkscan.io https://*.zksync.io https://*.zksync.dev https://storage.googleapis.com https://api.openchain.xyz https://raw.githubusercontent.com/ethereum/solc-bin/; style-src 'self' fonts.googleapis.com; font-src 'self' fonts.gstatic.com; img-src 'self' https://assets.coingecko.com https://coin-images.coingecko.com blob: data: https://firebasestorage.googleapis.com/v0/b/token-library.appspot.com/o/;"
COPY --from=build-stage /usr/src/app/packages/app/nginx.conf.template /etc/nginx/conf.d/default.conf.template
COPY --from=build-stage /usr/src/app/packages/app/dist /usr/share/nginx/html
CMD set -e; \
  case "$CSP_ENFORCE" in \
    true) export CSP_HEADER=Content-Security-Policy ;; \
    false|'') export CSP_HEADER=Content-Security-Policy-Report-Only ;; \
    *) echo 'Unrecognized CSP_ENFORCE; using report-only mode' >&2; export CSP_HEADER=Content-Security-Policy-Report-Only ;; \
  esac; \
  envsubst '$PORT $CSP_HEADER $CSP_REPORT_ONLY' \
    < /etc/nginx/conf.d/default.conf.template \
    > /etc/nginx/conf.d/default.conf; \
  exec nginx -g 'daemon off;'
