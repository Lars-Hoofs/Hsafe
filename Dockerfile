FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

FROM base AS manifests
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM manifests AS deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM manifests AS prod-deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod

FROM deps AS build
COPY . .
RUN pnpm --filter @kluis/api build && pnpm --filter @kluis/web build

FROM base AS api
ENV NODE_ENV=production
# poppler levert pdftotext en pdftoppm, voor het doorzoekbaar maken van pdf's
# en het maken van voorbeeldplaatjes. sharp brengt libvips zelf mee.
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils \
 && rm -rf /var/lib/apt/lists/*
# De workspace-indeling blijft staan: pnpm zet de pakketten van de api in
# apps/api/node_modules, dus dist moet daarnaast liggen om ze te vinden.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/migrations ./apps/api/migrations

# Het opslagvolume wordt hier gemount; zonder deze map vooraf maakt Docker hem
# aan als root en kan de container er niet in schrijven.
ARG STORAGE_PATH=/var/lib/kluis/data
RUN mkdir -p "$STORAGE_PATH" && chown -R node:node "$STORAGE_PATH"

WORKDIR /app/apps/api
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]

FROM caddy:2-alpine AS caddy
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv/web
