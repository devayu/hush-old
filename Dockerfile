FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json ./apps/api/
COPY apps/cli/package.json ./apps/cli/
COPY apps/web/package.json ./apps/web/
COPY packages/shared/package.json ./packages/shared/
RUN bun install --frozen-lockfile --production --filter @hush/api --filter @hush/shared
COPY packages/shared/src ./packages/shared/src
COPY apps/api/src ./apps/api/src
COPY apps/api/drizzle ./apps/api/drizzle
COPY deploy/entrypoint.sh ./deploy/entrypoint.sh
ENV NODE_ENV=production HUSH_HOST=0.0.0.0 HUSH_DB_PATH=/data/hush.db HUSH_SIGNUP=closed
ENTRYPOINT ["sh", "deploy/entrypoint.sh"]
CMD ["bun", "apps/api/src/index.ts"]
