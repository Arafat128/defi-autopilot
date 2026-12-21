# QMS Recurring DeFi Agent — Keeper Worker Image
# The Next.js dashboard deploys separately (e.g., Vercel or local Node); this container runs the viem keeper worker.
FROM node:20-slim

WORKDIR /app
COPY package*.json ./
COPY apps/worker/package.json apps/worker/
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/core/package.json packages/core/
RUN npm install --workspaces --include-workspace-root

COPY . .

EXPOSE 4010
CMD ["npm", "run", "worker"]
