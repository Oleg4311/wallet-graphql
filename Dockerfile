# One image serves three jobs: the API replicas, the one-shot migration step and the one-shot seed step.
# Only the command differs (see docker-compose.yml).

FROM node:22-bookworm-slim AS build
RUN apt-get -o Acquire::Retries=5 update \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
# Prisma downloads its engines during install; a flaky network should not fail the build.
RUN for i in 1 2 3 4; do npm ci --no-audit --no-fund && exit 0; echo "npm ci failed, retry $i"; sleep 5; done; exit 1
COPY prisma ./prisma
RUN for i in 1 2 3 4; do npx prisma generate && exit 0; echo "prisma generate failed, retry $i"; sleep 5; done; exit 1
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npx nest build
# Keep production dependencies only (the prisma CLI is one of them, it runs the migrations), then regenerate the client.
RUN npm prune --omit=dev --no-audit --no-fund \
    && for i in 1 2 3 4; do npx prisma generate && exit 0; sleep 5; done; exit 1

FROM node:22-bookworm-slim
RUN apt-get -o Acquire::Retries=5 update \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY prisma ./prisma
COPY public ./public
COPY examples ./examples
COPY scripts/render-start.sh ./scripts/render-start.sh
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
