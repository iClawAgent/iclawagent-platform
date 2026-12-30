FROM node:22-slim AS base
RUN corepack enable && corepack prepare pnpm@10 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/backoffice-api/package.json packages/backoffice-api/
RUN pnpm install --frozen-lockfile --prod=false

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /app/packages/backoffice-api/node_modules ./packages/backoffice-api/node_modules
COPY . .
RUN rm -f packages/shared/tsconfig.tsbuildinfo packages/backoffice-api/tsconfig.tsbuildinfo && \
    pnpm -C packages/shared build && pnpm -C packages/backoffice-api build

FROM node:22-slim AS runtime
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /app/packages/backoffice-api/node_modules ./packages/backoffice-api/node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/backoffice-api/dist ./packages/backoffice-api/dist
COPY packages/shared/package.json ./packages/shared/
COPY packages/backoffice-api/package.json ./packages/backoffice-api/

EXPOSE 8083
USER node
CMD ["node", "packages/backoffice-api/dist/index.js"]
