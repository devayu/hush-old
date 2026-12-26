# The dashboard, for hosts other than Vercel. The API uses Dockerfile.
FROM oven/bun:1.4.5-slim AS bun
FROM node:24-trixie-slim
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock tsconfig.base.json tsconfig.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/cli/package.json ./apps/cli/
COPY apps/web/package.json ./apps/web/
COPY packages/shared/package.json ./packages/shared/
RUN bun install --frozen-lockfile --filter hush --filter @hush/web --filter @hush/cli --filter @hush/shared
COPY packages/shared/ ./packages/shared/
COPY apps/cli/ ./apps/cli/
COPY apps/web/ ./apps/web/
# The address the install script downloads the command from.
ARG HUSH_SITE_ORIGIN
ENV NEXT_TELEMETRY_DISABLED=1
RUN export HUSH_SITE_ORIGIN="${HUSH_SITE_ORIGIN:-https://hush.offspace.studio}" && NODE_ENV=production bun run --cwd apps/web build \
    && chown -R node:node apps/web/.next
ENV NODE_ENV=production
USER node
WORKDIR /app/apps/web
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=4 \
    CMD ["node","-e","fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node","../../node_modules/next/dist/bin/next","start","--hostname","0.0.0.0","--port","3000"]
