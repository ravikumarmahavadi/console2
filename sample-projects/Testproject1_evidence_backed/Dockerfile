FROM node:22-alpine

ARG GIT_COMMIT=unknown
ARG BUILD_URL=unknown
ARG IMAGE_DIGEST=unknown

LABEL org.opencontainers.image.title="topoflow-demo-order-api" \
      org.opencontainers.image.revision="$GIT_COMMIT" \
      org.opencontainers.image.source="$BUILD_URL"

ENV NODE_ENV=production \
    PORT=3000 \
    GIT_COMMIT=$GIT_COMMIT \
    IMAGE_DIGEST=$IMAGE_DIGEST

WORKDIR /app
COPY package.json ./
COPY app.js server.js ./

RUN chown -R node:node /app
USER node

EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
