# NestJS API image. Build context is the monorepo root.
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate
COPY . .
RUN pnpm install --no-frozen-lockfile \
  && pnpm exec turbo run build --filter=@seo/api...

FROM node:22-alpine AS runner
WORKDIR /repo
ENV NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate
COPY --from=build /repo ./
EXPOSE 4000
CMD ["node", "apps/api/dist/main.js"]
