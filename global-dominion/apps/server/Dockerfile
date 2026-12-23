# Contesto di build: la cartella global-dominion (vedi docker-compose.yml)
FROM node:22-slim AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY --from=build /app /app
USER node
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=4s --start-period=15s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# node riceve direttamente SIGTERM: le partite vengono salvate prima dell'uscita
CMD ["node", "--import", "tsx", "apps/server/src/main.ts"]
