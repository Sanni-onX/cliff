# Cliff: one container serves the API and the built web app.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build -w @cliff/web && npm run typecheck -w @cliff/api

FROM node:22-slim
ENV NODE_ENV=production \
    PORT=8787 \
    DATABASE_URL=file:/data/cliff.db \
    TRUST_PROXY=true
WORKDIR /app
COPY --from=build /app /app
# No VOLUME instruction: Railway rejects it and mounts its own volume at /data.
# Hosted volumes are mounted owned by root, so the process runs as root to be
# able to write the database there. With plain Docker, pass -v cliff-data:/data.
RUN mkdir -p /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/methodology').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Provider keys come from the platform's environment settings, never from the image.
CMD ["npm", "run", "start", "-w", "@cliff/api"]
