# Next.js web image. Build context is the monorepo root.
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate
COPY . .
ARG NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN pnpm install --no-frozen-lockfile \
  && pnpm exec turbo run build --filter=@seo/web...

FROM node:22-alpine AS runner
WORKDIR /repo
ENV NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate
COPY --from=build /repo ./
EXPOSE 3000
CMD ["pnpm", "--filter", "@seo/web", "start"]
