FROM node:22-slim AS development
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

FROM development AS build
# Both are fixed at build time: Next.js stores rewrites and NEXT_PUBLIC_ values in the build.
ARG API_URL=http://api:8000
ARG NEXT_PUBLIC_WS_URL=ws://localhost:8000/ws
ENV API_URL=$API_URL NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node /app/.next/standalone ./
COPY --from=build --chown=node /app/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]
