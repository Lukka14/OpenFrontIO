# Self-hosted OpenFront for playing with friends.
#
# Runs the same three processes as `npm run dev`: the Vite client server
# (port 9000, the only one exposed), the game server and the local Discord
# login service. Dev mode is deliberate: production mode expects OpenFront's
# hosted account API and refuses guests.
#
# Built and started by deploy/docker-compose.yml.
FROM node:24-slim
WORKDIR /app
RUN npm install --global --ignore-scripts npm@12.1.0

ENV HUSKY=0
# Dependencies first, so code-only changes reuse this layer.
COPY package*.json .npmrc ./
COPY packages/engine/package.json ./packages/engine/
COPY packages/engine-api/package.json ./packages/engine-api/
COPY packages/engine-lib/package.json ./packages/engine-lib/
COPY packages/shared/package.json ./packages/shared/
COPY packages/zbin/package.json ./packages/zbin/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts

COPY . .

# Defaults; deploy/docker-compose.yml adds the server's own env file on top.
ENV GAME_ENV=dev \
    DOMAIN=localhost \
    GIT_COMMIT=DEV \
    SKIP_BROWSER_OPEN=true \
    VITE_HOST=lan \
    TURNSTILE_SITE_KEY=1x00000000000000000000AA \
    PATH=/app/node_modules/.bin:$PATH

# Runs unprivileged: as `node` by default, or as the uid that owns the
# server's data files (docker-compose.yml sets `user:`). Code stays root-owned
# and read-only; only Vite's cache dirs are writable by any user.
RUN mkdir -p node_modules/.vite node_modules/.vite-temp local-auth/data \
 && chmod 1777 /app node_modules/.vite node_modules/.vite-temp
ENV HOME=/tmp

EXPOSE 9000
USER node
CMD ["concurrently", "-n", "client,server,auth", "--kill-others", \
     "vite", "tsx src/server/Server.ts", "tsx local-auth/server.ts"]
