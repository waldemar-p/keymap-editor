# Local image for compose.local.yml: `dev` runs pnpm against the bind-mounted repo,
# `app` serves the editor with the Local and Clipboard sources and without GitHub.
# Runs as the image's `node` user (uid 1000), so files it writes into mounts belong to uid 1000 on the host.

FROM node:22-bookworm-slim AS dev
RUN npm install -g pnpm@9.15.0 && mkdir /app && chown node:node /app
USER node
WORKDIR /app
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node packages/keymap-core/package.json packages/keymap-core/
RUN pnpm install --frozen-lockfile

FROM dev AS app
COPY --chown=node:node . .
ENV VITE_ENABLE_GITHUB=false \
    VITE_ENABLE_LOCAL=true \
    VITE_GITHUB_APP_NAME= \
    VITE_API_BASE_URL=
RUN pnpm build
# The local adapter checks Host and Origin against loopback and APP_BASE_URL,
# so open the editor at http://127.0.0.1:8080, not localhost.
ENV HOST=0.0.0.0 \
    PORT=8080 \
    ENABLE_LOCAL=true \
    ENABLE_GITHUB=false \
    APP_BASE_URL=http://127.0.0.1:8080 \
    ZMK_CONFIG_PATH=/zmk-config
EXPOSE 8080
CMD ["node", "apps/api/dist/index.js"]
