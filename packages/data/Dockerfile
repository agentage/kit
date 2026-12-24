# The data service from this tree (context = repo root): docker build -f packages/data/Dockerfile .
FROM node:26-alpine AS build
WORKDIR /src
COPY . .
RUN npm ci --no-audit --no-fund && npm run build
RUN rm -rf node_modules packages/*/node_modules packages/*/src \
  && npm ci --omit=dev --omit=peer --omit=optional --ignore-scripts --no-audit --no-fund -w @agentage/data

FROM node:26-alpine
ARG COMMIT_SHA=unknown
ARG BUILD_TIME=unknown
ARG VERSION=0.0.0
ENV NODE_ENV=production COMMIT_SHA=$COMMIT_SHA BUILD_TIME=$BUILD_TIME VERSION=$VERSION PORT=8080
LABEL org.opencontainers.image.source=https://github.com/agentage/kit \
  org.opencontainers.image.revision=$COMMIT_SHA org.opencontainers.image.version=$VERSION
# git serves the git type (upload-pack, receive-pack); with none, only that type is refused.
RUN apk add --no-cache git
# The operator commands, run as `docker exec <container> ops <command>` (docs/data-operator.md).
RUN printf '#!/bin/sh\nexec node /app/packages/data/dist/ops.js "$@"\n' >/usr/local/bin/ops && chmod 755 /usr/local/bin/ops
WORKDIR /app
COPY --from=build /src/package.json /src/package-lock.json ./
COPY --from=build /src/node_modules ./node_modules
# Only what runs: the service, and the kit it imports (workspace links in node_modules point here).
COPY --from=build /src/packages/data ./packages/data
COPY --from=build /src/packages/extension ./packages/extension
USER node
EXPOSE 8080
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# The V8 heap cap is the last layer: past it the process exits (134) and the orchestrator restarts it.
ENTRYPOINT ["node", "--max-old-space-size=96", "/app/node_modules/.bin/agentage-data"]
