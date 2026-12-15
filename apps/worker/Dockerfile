# BullMQ worker image. Build context is the monorepo root.
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate
COPY . .
RUN pnpm install --no-frozen-lockfile \
  && pnpm exec turbo run build --filter=@seo/worker...

FROM node:22-alpine AS runner
WORKDIR /repo
ENV NODE_ENV=production
# Chromium for optional Playwright JavaScript rendering (playwright-core, system browser).
RUN apk add --no-cache chromium
ENV CHROMIUM_PATH=/usr/bin/chromium-browser
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate
COPY --from=build /repo ./
CMD ["node", "apps/worker/dist/main.js"]
