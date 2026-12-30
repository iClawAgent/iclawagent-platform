FROM node:22-slim AS base
RUN corepack enable && corepack prepare pnpm@10 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/portal-api/package.json packages/portal-api/
RUN pnpm install --frozen-lockfile --prod=false

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /app/packages/portal-api/node_modules ./packages/portal-api/node_modules
COPY . .
RUN rm -f packages/shared/tsconfig.tsbuildinfo packages/portal-api/tsconfig.tsbuildinfo && \
    pnpm -C packages/shared build && pnpm -C packages/portal-api build

FROM node:22-slim AS runtime
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /app/packages/portal-api/node_modules ./packages/portal-api/node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/portal-api/dist ./packages/portal-api/dist
COPY packages/shared/package.json ./packages/shared/
COPY packages/portal-api/package.json ./packages/portal-api/

EXPOSE 8080
USER node
CMD ["node", "packages/portal-api/dist/index.js"]
