import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

// Next.js only reads .env files from apps/dashboard/, but this repo keeps its
// single .env at the repo root (see .env.example / README). Without this the
// Edge middleware never sees DASHBOARD_ALLOW_REMOTE / DASHBOARD_API_TOKEN and
// silently stays in localhost-only mode. Real environment variables win.
const here = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(here, '..', '..', '.env') })

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@autopilot/core'],
}

export default nextConfig
