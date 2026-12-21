FROM node:22-slim AS build
RUN corepack enable
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @fieldbook/api
COPY apps/api apps/api
RUN pnpm --filter @fieldbook/api build && pnpm --filter @fieldbook/api deploy --prod --legacy /out

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
COPY apps/api/migrations ./migrations
USER node
EXPOSE 4000
# The same image runs the API ("node dist/server.js") and the worker ("node dist/worker.js").
CMD ["node", "dist/server.js"]
