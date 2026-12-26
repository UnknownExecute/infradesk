FROM node:24-alpine AS build
WORKDIR /app
RUN npm install --global pnpm@10.28.0
COPY . .
RUN pnpm install --frozen-lockfile --filter @infradesk/web... --filter @infradesk/api...
RUN pnpm --filter @infradesk/web build
# Zum Laufen braucht es nur den Dienst und die fertige Oberfläche
RUN mkdir /out && mv apps/web/dist /out/web \
  && rm -rf node_modules apps/*/node_modules packages/*/node_modules apps/web \
  && pnpm install --prod --frozen-lockfile --filter @infradesk/api... \
  && mkdir -p apps/web && mv /out/web apps/web/dist

FROM node:24-alpine
ENV NODE_ENV=production INFRADESK_HOST=0.0.0.0
WORKDIR /app/apps/api
COPY --from=build /app /app
USER node
EXPOSE 5190
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD ["node", "-e", "fetch('http://localhost:5190/api/state').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--import", "tsx", "src/main.ts"]
