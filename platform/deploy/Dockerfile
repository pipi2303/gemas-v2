FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY src ./src
COPY public ./public
COPY modules ./modules
COPY index.html tsconfig.json vite*.ts postcss.config.mjs ./
COPY server ./server
RUN ./node_modules/.bin/esbuild server/index.ts --bundle --platform=node --format=cjs --packages=external --outfile=worker.cjs && npm run lab:build && npm prune --omit=dev --ignore-scripts

FROM postgres:16-alpine
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/lib/libstdc++.so.6* /usr/lib/
COPY --from=build /usr/lib/libgcc_s.so.1 /usr/lib/
WORKDIR /app
COPY --from=build /app/worker.cjs ./worker.cjs
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.gemas-local/web ./.gemas-local/web
COPY package.json ./
COPY platform ./platform
COPY server ./server
COPY modules ./modules
RUN node -v && mkdir -p /edge /broker /workers .gemas-local/backups .gemas-local/snapshots && \
    chmod -R a+rX,go-w platform server modules .gemas-local/web package.json && chown 1001:1001 /edge /broker /workers .gemas-local/backups .gemas-local/snapshots
ENTRYPOINT ["node","platform/deploy/start.mjs"]
