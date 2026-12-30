FROM node:22-slim AS base
RUN corepack enable && corepack prepare pnpm@10 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/orchestrator/package.json packages/orchestrator/
RUN pnpm install --frozen-lockfile --prod=false

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /app/packages/orchestrator/node_modules ./packages/orchestrator/node_modules
COPY . .
RUN rm -f packages/shared/tsconfig.tsbuildinfo packages/orchestrator/tsconfig.tsbuildinfo && \
    pnpm -C packages/shared build && pnpm -C packages/orchestrator build

FROM node:22-slim AS runtime
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /app/packages/orchestrator/node_modules ./packages/orchestrator/node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/orchestrator/dist ./packages/orchestrator/dist
COPY packages/shared/package.json ./packages/shared/
COPY packages/orchestrator/package.json ./packages/orchestrator/

EXPOSE 8081
USER node
CMD ["node", "packages/orchestrator/dist/index.js"]
