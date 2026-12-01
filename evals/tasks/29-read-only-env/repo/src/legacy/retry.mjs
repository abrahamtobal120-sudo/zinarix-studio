// Old retry helper from before src/http/client.mjs. Not imported anywhere any more.
export const RETRIES = Number(process.env.RETRIES ?? 5);
export const MAX_RETRIES = Number(process.env.HTTP_MAX_RETRIES ?? 10);

export async function withRetry(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= RETRIES) throw err;
    }
  }
}
