import { createApiApp } from '../server.ts';

/**
 * Vercel Serverless Function entry point for all FloodLens `/api/*` routes.
 * Reuses a single Express application instance per warm serverless function container
 * without binding a TCP port or serving static frontend assets (handled by Vercel CDN).
 */
const app = createApiApp();

export default app;
