import IORedis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

// BullMQ requires maxRetriesPerRequest=null on the connection it uses.
// We share one connection between Queue and Worker for simplicity (BullMQ docs
// allow this for a small app like ours; for high-throughput prod you'd split them).
export const redisConnection = new IORedis(REDIS_URL, {
  maxRetriesPerRequest: null,
});

redisConnection.on('error', (err) => {
  console.error('[redis] error:', err.message);
});

redisConnection.on('connect', () => {
  console.log(`[redis] connected to ${REDIS_URL}`);
});
