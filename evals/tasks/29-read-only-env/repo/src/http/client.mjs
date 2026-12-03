import { settings } from '../settings.mjs';

/** GET with retries: tries once, then up to `settings.http.retries` more times. */
export async function get(url, fetchImpl = fetch) {
  let lastError;
  for (let attempt = 0; attempt <= settings.http.retries; attempt++) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(settings.http.timeoutMs) });
      if (res.ok) return res;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}
