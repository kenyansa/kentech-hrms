# Three images from one file: "api" also runs the worker and the migrations, "web" serves the app,
# and "backup" copies the data.
FROM node:24-slim AS base
# Prisma's migration engine needs OpenSSL, which the slim image leaves out.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Only what decides the dependencies, so a change in the code does not install them again.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma/schema.prisma apps/api/prisma/
COPY apps/web/package.json apps/web/

FROM base AS web-build
RUN npm ci --workspace @hrms/web --workspace @hrms/shared --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build --workspace @hrms/web

FROM caddy:2-alpine AS web
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/apps/web/dist /srv

# The same PostgreSQL as the database, so its tools always fit.
FROM postgres:16-alpine AS backup
RUN apk add --no-cache nodejs
RUN mkdir -p /backups /data/files && chown -R 1000:1000 /backups /data
COPY docker/backup.ts /app/backup.ts
# The user that owns the files in the API's image.
USER 1000:1000
ENTRYPOINT ["node", "/app/backup.ts"]
CMD ["loop"]

FROM base AS api
RUN npm ci --omit=dev --workspace @hrms/api --workspace @hrms/shared --no-audit --no-fund && npm cache clean --force
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
# A new volume copies the owner of this folder, so the API can write to it without being root.
RUN mkdir -p /data/files && chown -R node:node /data
ENV FILES_DIR=/data/files
WORKDIR /app/apps/api
USER node
EXPOSE 4100
# Not through npm, which does not always pass on the signal to stop.
CMD ["node", "--import", "tsx", "src/server.ts"]
