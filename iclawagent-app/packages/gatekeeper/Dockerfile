FROM node:22-slim AS base
RUN corepack enable && corepack prepare pnpm@10 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/gatekeeper/package.json packages/gatekeeper/
RUN pnpm install --frozen-lockfile --prod=false

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /app/packages/gatekeeper/node_modules ./packages/gatekeeper/node_modules
COPY . .
RUN rm -f packages/shared/tsconfig.tsbuildinfo packages/gatekeeper/tsconfig.tsbuildinfo && \
    pnpm -C packages/shared build && pnpm -C packages/gatekeeper build

FROM node:22-slim AS runtime
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/gatekeeper/node_modules ./packages/gatekeeper/node_modules
COPY --from=build /app/packages/gatekeeper/dist ./packages/gatekeeper/dist
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY packages/gatekeeper/package.json ./packages/gatekeeper/
COPY packages/shared/package.json ./packages/shared/

EXPOSE 8082
ENV PORT=8082
USER node
CMD ["node", "packages/gatekeeper/dist/index.js"]
