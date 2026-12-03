import { env } from './env.mjs';

export const settings = {
  port: env('PORT', 8080),
  logLevel: env('LOG_LEVEL', 'info'),
  http: {
    timeoutMs: env('HTTP_TIMEOUT_MS', 10_000),
    retries: env('HTTP_RETRIES', 3),
  },
  queue: {
    retries: env('QUEUE_RETRIES', 8),
  },
};
