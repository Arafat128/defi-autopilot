# Worker image (official WaaP pattern + monorepo build).
# The dashboard deploys separately (e.g. Vercel); this runs the agent worker.
FROM node:20-slim

RUN npm install -g @human.tech/waap-cli@latest

WORKDIR /app
COPY package*.json ./
COPY apps/worker/package.json apps/worker/
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/core/package.json packages/core/
COPY packages/core/prisma packages/core/prisma
RUN npm install --workspaces --include-workspace-root

COPY . .
RUN npx prisma generate --schema packages/core/prisma/schema.prisma

# session persisted via volume at /root/.waap-cli (see docker-compose.yml)
CMD ["npm", "run", "worker"]
