# The production image (E11 S94). deploy/compose.yml builds and runs it; see
# deploy/README.md. Development does not use it. No secret goes in: every
# setting is given to the running container.
FROM node:26-slim AS build
WORKDIR /app
# Prisma's migration engine needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
# Our own postinstall needs the source, which is copied below; the packages'
# own install scripts are run by the rebuild.
RUN npm ci --ignore-scripts --no-audit --no-fund && npm rebuild prisma @prisma/engines
COPY . .
RUN npx prisma generate && npm run build
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund && rm -rf .next/cache

FROM node:26-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
# next.config.ts reads the security headers from src/lib.
COPY --from=build /app/package.json /app/next.config.ts /app/prisma.config.ts ./
COPY --from=build /app/src/lib ./src/lib
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/deploy/run-jobs.mjs ./deploy/run-jobs.mjs
# A new volume takes over this folder's owner, so the app can write to it.
RUN mkdir -p /data/files && chown -R node:node /data/files
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
