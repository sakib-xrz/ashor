FROM node:22-slim AS development
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci
COPY . .

FROM development AS build
RUN npm run build

FROM build AS production-modules
RUN npm prune --omit=dev --ignore-scripts

FROM node:22-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-modules --chown=node /app/node_modules ./node_modules
COPY --from=build --chown=node /app/dist ./dist
COPY --chown=node package.json prisma.config.ts ./
COPY --chown=node prisma ./prisma
COPY --chown=node venues ./venues
USER node
EXPOSE 8000
CMD ["node", "--enable-source-maps", "dist/server.js"]
