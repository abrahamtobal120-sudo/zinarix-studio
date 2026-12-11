import type { MailDraft } from '../../shared/api';

/**
 * E-mail links (mailto:) opened from the system when Varen is the mail app: they become a
 * draft in the Mail panel. The panel may not be mounted yet, so the draft waits here.
 */

/** mailto:a@b.com,c@d.com?cc=…&subject=…&body=… → a draft (nothing is sent by this). */
export function parseMailto(url: string): MailDraft {
  const raw = url.replace(/^mailto:/i, '');
  const q = raw.indexOf('?');
  const dec = (v: string) => {
    try {
      return decodeURIComponent(v.replace(/\+/g, '%20'));
    } catch {
      return v;
    }
  };
  const to = [dec(q < 0 ? raw : raw.slice(0, q))];
  const params = new URLSearchParams(q < 0 ? '' : raw.slice(q + 1));
  const cc: string[] = [];
  let subject = '';
  let text = '';
  for (const [k, v] of params) {
    const key = k.toLowerCase();
    if (key === 'to') to.push(v);
    else if (key === 'cc') cc.push(v);
    else if (key === 'subject') subject = v;
    else if (key === 'body') text = v;
  }
  const list = (xs: string[]) =>
    xs
      .flatMap((x) => x.split(','))
      .map((x) => x.trim())
      .filter(Boolean)
      .join(', ');
  return {
    to: list(to),
    ...(cc.length ? { cc: list(cc) } : {}),
    subject: subject.slice(0, 500),
    text: text.slice(0, 50_000),
  };
}

let pending: MailDraft | null = null;
const listeners = new Set<(d: MailDraft) => void>();

/** Hands a draft to the Mail panel (now if it is open, else when it opens). */
export function offerMailDraft(d: MailDraft): void {
  if (listeners.size) for (const l of listeners) l(d);
  else pending = d;
}

/** The Mail panel listens while mounted; a draft that arrived before is given right away. */
export function onMailDraft(fn: (d: MailDraft) => void): () => void {
  listeners.add(fn);
  if (pending) {
    const d = pending;
    pending = null;
    fn(d);
  }
  return () => listeners.delete(fn);
}
