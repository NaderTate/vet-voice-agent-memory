import { PrismaNeon } from '@prisma/adapter-neon';
import { PrismaClient } from './generated/prisma/client.js';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set in .env');
}

// Neon driver adapter — Prisma 7 requires an adapter when not using Accelerate.
// PrismaNeon uses @neondatabase/serverless under the hood (HTTP-over-fetch on
// edge runtimes, WebSockets on Node) so we don't pull in the full pg client.
const adapter = new PrismaNeon({ connectionString: process.env.DATABASE_URL });

export const prisma = new PrismaClient({
  adapter,
  log: process.env.NODE_ENV === 'production' ? ['error'] : ['error', 'warn'],
});
