import { stripeTestKey } from '../../shared/integrations.js';
import {
  fail,
  httpJson,
  needKeys,
  num,
  ok,
  str,
  strs,
  type IntegrationCtx,
  type IntegrationModule,
} from './types.js';

/**
 * Stripe in TEST MODE ONLY: products, prices, webhooks and test Checkout sessions. A key that
 * is not a test key is refused before every call, and so is any answer that says livemode.
 */

const API = 'https://api.stripe.com/v1';

const KINDS: Record<string, string> = {
  products: 'products',
  prices: 'prices',
  customers: 'customers',
  payment_intents: 'payment_intents',
  charges: 'charges',
  subscriptions: 'subscriptions',
  checkout_sessions: 'checkout/sessions',
  webhook_endpoints: 'webhook_endpoints',
  events: 'events',
  invoices: 'invoices',
};

const INTERVALS = ['day', 'week', 'month', 'year'];

const ARCHIVE: Record<string, { prefix: string; label: string }> = {
  product: { prefix: 'prod_', label: 'desactivar el producto' },
  price: { prefix: 'price_', label: 'desactivar el precio' },
  webhook_endpoint: { prefix: 'we_', label: 'borrar el webhook' },
};

const LIVE_MSG =
  'Stripe solo funciona en modo de prueba en Zinarix: la clave guardada no es de prueba (sk_test_… o rk_test_…). Pide al usuario que ponga su clave de prueba en Configuración → Integraciones → Stripe.';

/** The saved key, only if it is a test key (checked again before every call). */
export function stripeKey(ctx: IntegrationCtx): string {
  const c = ctx.creds('stripe');
  if (!c?.token) throw new Error(needKeys('Stripe'));
  if (!stripeTestKey(c.token)) throw new Error(LIVE_MSG);
  return c.token.trim();
}

/** Refuses any answer from live mode (the object itself or the items of a list). */
export function assertTestMode(j: unknown): void {
  const o = j as { livemode?: unknown; data?: unknown } | null;
  const live =
    o?.livemode === true ||
    (Array.isArray(o?.data) &&
      (o.data as { livemode?: unknown }[]).some((x) => x?.livemode === true));
  if (live)
    throw new Error(
      'Stripe respondió con datos en modo real (livemode). Zinarix solo trabaja en modo de prueba.',
    );
}

/**
 * Stripe's form encoding: nested objects as a[b][c]=v, arrays of plain values as a[]=v,
 * arrays of objects as a[0][b]=v. undefined / null are left out.
 */
export function encodeForm(obj: Record<string, unknown>): URLSearchParams {
  const out = new URLSearchParams();
  const put = (key: string, v: unknown): void => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) {
      v.forEach((x, i) =>
        put(x !== null && typeof x === 'object' ? `${key}[${i}]` : `${key}[]`, x),
      );
    } else if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) put(`${key}[${k}]`, x);
    } else out.append(key, String(v));
  };
  for (const [k, v] of Object.entries(obj)) put(k, v);
  return out;
}

async function api<T>(
  ctx: IntegrationCtx,
  path: string,
  init: { method?: string; form?: Record<string, unknown> } = {},
): Promise<T> {
  const key = stripeKey(ctx);
  const j = await httpJson<T>(`${API}${path}`, {
    method: init.method ?? (init.form ? 'POST' : 'GET'),
    form: init.form ? encodeForm(init.form) : undefined,
    headers: { Authorization: `Bearer ${key}` },
    signal: ctx.signal,
  });
  assertTestMode(j);
  return j;
}

export function stripeId(v: string, what = 'Id de Stripe'): string {
  if (!/^[A-Za-z0-9_]{3,255}$/.test(v)) throw new Error(`${what} no válido: ${v || '(vacío)'}`);
  return v;
}

const ZERO_DECIMAL = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
]);

export function money(amount: unknown, currency: unknown): string {
  if (typeof amount !== 'number') return '?';
  const c = String(currency ?? '').toLowerCase();
  return `${ZERO_DECIMAL.has(c) ? String(amount) : (amount / 100).toFixed(2)} ${c.toUpperCase()}`;
}

/** "•••• last 4" of a secret (webhook signing secrets, client secrets). */
export function mask(s: string): string {
  return s.length > 8 ? `••••${s.slice(-4)}` : '••••';
}

/** Secrets in an object are replaced by their mask before the model sees them. */
function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [
        k,
        /^(secret|client_secret)$/.test(k) && typeof x === 'string' ? mask(x) : scrub(x),
      ]),
    );
  return v;
}

const when = (t: unknown): string =>
  typeof t === 'number' ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') : '';

type Obj = Record<string, unknown>;

/** One compact text line per object of a list. */
export function row(kind: string, o: Obj): string {
  const s = (k: string): string => (o[k] === null || o[k] === undefined ? '' : String(o[k]));
  switch (kind) {
    case 'products':
      return `${s('id')} · ${s('name')} · ${o.active ? 'activo' : 'inactivo'} · precio ${s('default_price') || '-'}`;
    case 'prices': {
      const r = o.recurring as Obj | null;
      return `${s('id')} · ${s('product')} · ${money(o.unit_amount, o.currency)}${r ? ` / ${String(r.interval)}` : ' (único)'} · ${o.active ? 'activo' : 'inactivo'}${o.nickname ? ` · ${s('nickname')}` : ''}`;
    }
    case 'customers':
      return `${s('id')} · ${s('email') || '-'} · ${s('name') || '-'} · ${when(o.created)}`;
    case 'payment_intents':
      return `${s('id')} · ${money(o.amount, o.currency)} · ${s('status')} · cliente ${s('customer') || '-'} · ${when(o.created)}`;
    case 'charges':
      return `${s('id')} · ${money(o.amount, o.currency)} · ${s('status')}${o.refunded ? ' · reembolsado' : ''} · cliente ${s('customer') || '-'} · ${when(o.created)}`;
    case 'subscriptions': {
      const items = ((o.items as { data?: Obj[] } | undefined)?.data ?? []).map((i) =>
        String((i.price as Obj | undefined)?.id ?? ''),
      );
      return `${s('id')} · cliente ${s('customer')} · ${s('status')} · precios ${items.join(', ') || '-'} · ${when(o.created)}`;
    }
    case 'checkout_sessions':
      return `${s('id')} · ${s('mode')} · ${s('status')} / ${s('payment_status')} · ${money(o.amount_total, o.currency)} · ${when(o.created)}${o.url ? ` · ${s('url')}` : ''}`;
    case 'webhook_endpoints':
      return `${s('id')} · ${s('url')} · ${s('status')} · ${((o.enabled_events as string[] | undefined) ?? []).join(', ')}`;
    case 'events':
      return `${s('id')} · ${s('type')} · ${when(o.created)}`;
    case 'invoices':
      return `${s('id')} · cliente ${s('customer')} · ${s('status')} · ${money(o.total, o.currency)} · ${when(o.created)}${o.hosted_invoice_url ? ` · ${s('hosted_invoice_url')}` : ''}`;
  }
  return s('id');
}

/** The price fields of create_product / create_price, validated. */
export function priceData(a: Obj, required: boolean): Obj | null {
  const has = a.unit_amount !== undefined && a.unit_amount !== null;
  if (!has) {
    if (required) throw new Error('Falta unit_amount (en céntimos: 1999 = 19,99).');
    return null;
  }
  const amount = typeof a.unit_amount === 'number' ? a.unit_amount : Number(a.unit_amount);
  if (!Number.isInteger(amount) || amount < 0 || amount > 99_999_999)
    throw new Error('unit_amount debe ser un entero en céntimos (1999 = 19,99).');
  const currency = str(a, 'currency').toLowerCase();
  if (!/^[a-z]{3}$/.test(currency))
    throw new Error('Falta currency (código de 3 letras: usd, eur, mxn…).');
  const out: Obj = { unit_amount: amount, currency };
  const interval = str(a, 'interval');
  if (interval) {
    if (!INTERVALS.includes(interval)) throw new Error(`interval: ${INTERVALS.join(', ')}.`);
    out.recurring = { interval };
  }
  return out;
}

const priceText = (p: Obj): string =>
  `${money(p.unit_amount, p.currency)}${p.recurring ? ` / ${String((p.recurring as Obj).interval)}` : ''}`;

const kindEnum = { type: 'string', enum: Object.keys(KINDS) };
const priceProps = {
  unit_amount: {
    type: 'integer',
    description: 'Amount in the smallest unit (cents): 1999 = 19.99',
  },
  currency: { type: 'string', description: '3-letter code: usd, eur, mxn…' },
  interval: {
    type: 'string',
    enum: INTERVALS,
    description: 'For a subscription price; omit for one-time',
  },
};

export const stripe: IntegrationModule = {
  group: {
    id: 'stripe',
    summary: 'Stripe in test mode: products, prices, webhooks, test Checkout',
    prompt:
      "- stripe_list, stripe_get: read the user's Stripe account in TEST MODE (products, prices, customers, payments, subscriptions, checkout sessions, webhooks, events, invoices). stripe_create_product, stripe_create_price, stripe_create_webhook, stripe_create_checkout and stripe_archive change things; the user approves them. Only test keys work: if a tool says the key is not a test key, tell the user to save a sk_test_ key; never ask for keys in the chat. Webhook signing secrets come back masked: tell the user to copy the secret from the Stripe dashboard into their own .env (STRIPE_WEBHOOK_SECRET); never write keys into code. Amounts are in cents.",
    hint: /\b(stripe|pagos?|payments?|checkout|suscripci\w*|subscriptions?)\b/i,
  },
  tools: [
    {
      name: 'stripe_list',
      description:
        'List Stripe test-mode objects of one kind, newest first, one line each. Use starting_after (last id) for the next page.',
      parameters: {
        type: 'object',
        properties: {
          kind: kindEnum,
          limit: { type: 'integer', minimum: 1, maximum: 100 },
          starting_after: { type: 'string' },
        },
        required: ['kind'],
      },
    },
    {
      name: 'stripe_get',
      description: 'One Stripe test-mode object in full (JSON; secrets masked).',
      parameters: {
        type: 'object',
        properties: { kind: kindEnum, id: { type: 'string' } },
        required: ['kind', 'id'],
      },
    },
    {
      name: 'stripe_create_product',
      description:
        'Create a test-mode product, optionally with its default price (unit_amount + currency, interval for a subscription). The user approves it.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string' }, description: { type: 'string' }, ...priceProps },
        required: ['name'],
      },
    },
    {
      name: 'stripe_create_price',
      description: 'Create a test-mode price for an existing product. The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          product: { type: 'string', description: 'prod_…' },
          ...priceProps,
          nickname: { type: 'string' },
        },
        required: ['product', 'unit_amount', 'currency'],
      },
    },
    {
      name: 'stripe_create_webhook',
      description:
        'Create a test-mode webhook endpoint (https URL) for the given events (e.g. checkout.session.completed, or "*"). The signing secret comes back masked; the user copies it from the dashboard. The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          enabled_events: { type: 'array', items: { type: 'string' } },
          description: { type: 'string' },
        },
        required: ['url', 'enabled_events'],
      },
    },
    {
      name: 'stripe_create_checkout',
      description:
        'Create a test Checkout Session for a price (subscription mode when the price is recurring) and return its URL, to pay with test card 4242 4242 4242 4242. The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          price: { type: 'string', description: 'price_…' },
          quantity: { type: 'integer', minimum: 1, maximum: 999 },
          success_url: {
            type: 'string',
            description: 'Default: https://example.com/success?session_id={CHECKOUT_SESSION_ID}',
          },
          cancel_url: { type: 'string' },
        },
        required: ['price'],
      },
    },
    {
      name: 'stripe_archive',
      description:
        'Deactivate a test-mode product or price (they cannot be deleted once used), or delete a webhook endpoint. The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: Object.keys(ARCHIVE) },
          id: { type: 'string' },
        },
        required: ['kind', 'id'],
      },
    },
  ],
  readOnly: ['stripe_list', 'stripe_get'],
  preview(name, a, ctx) {
    if (stripe.readOnly.includes(name)) return null;
    try {
      stripeKey(ctx);
      switch (name) {
        case 'stripe_create_product': {
          const n = str(a, 'name');
          if (!n) return { error: 'Falta name.' };
          const p = priceData(a, false);
          return {
            risk: 'medium',
            warning: 'La IA creará un producto en Stripe (modo de prueba).',
            allowKey: 'stripe:create',
            action: `Stripe (prueba) · producto "${n}"${p ? ` · ${priceText(p)}` : ''}`,
          };
        }
        case 'stripe_create_price': {
          const prod = stripeId(str(a, 'product'), 'Producto');
          const p = priceData(a, true)!;
          return {
            risk: 'medium',
            warning: 'La IA creará un precio en Stripe (modo de prueba).',
            allowKey: 'stripe:create',
            action: `Stripe (prueba) · precio ${priceText(p)} para ${prod}`,
          };
        }
        case 'stripe_create_webhook': {
          const url = str(a, 'url');
          if (!/^https:\/\/[^\s]+$/.test(url))
            return { error: 'url debe empezar por https:// (Stripe no acepta http).' };
          const ev = strs(a, 'enabled_events');
          if (!ev.length)
            return { error: 'Falta enabled_events (p. ej. ["checkout.session.completed"]).' };
          return {
            risk: 'medium',
            warning:
              'La IA creará un webhook en Stripe (modo de prueba): Stripe enviará esos eventos a la URL.',
            allowKey: 'stripe:webhook',
            action: `Stripe (prueba) · webhook → ${url}`,
            command: ev.join(', '),
          };
        }
        case 'stripe_create_checkout': {
          const price = stripeId(str(a, 'price'), 'Precio');
          return {
            risk: 'medium',
            warning: 'La IA creará una sesión de Checkout de prueba (no cobra dinero real).',
            allowKey: 'stripe:checkout',
            action: `Stripe (prueba) · Checkout de ${price} × ${num(a, 'quantity', 1, 1, 999)}`,
          };
        }
        case 'stripe_archive': {
          const kind = str(a, 'kind');
          const k = ARCHIVE[kind];
          if (!k) return { error: `kind: ${Object.keys(ARCHIVE).join(', ')}.` };
          const id = stripeId(str(a, 'id'));
          if (!id.startsWith(k.prefix))
            return { error: `Un ${kind} empieza por ${k.prefix}: ${id}` };
          return {
            risk: 'high',
            warning: `La IA va a ${k.label} en Stripe (modo de prueba).`,
            action: `Stripe (prueba) · ${k.label} ${id}`,
          };
        }
      }
      return null;
    } catch (e) {
      return { error: (e as Error).message };
    }
  },
  async run(name, a, ctx) {
    try {
      stripeKey(ctx);
      switch (name) {
        case 'stripe_list': {
          const kind = str(a, 'kind');
          const path = KINDS[kind];
          if (!path) return fail(`kind: ${Object.keys(KINDS).join(', ')}.`);
          const q = new URLSearchParams({ limit: String(num(a, 'limit', 20, 1, 100)) });
          if (str(a, 'starting_after')) q.set('starting_after', stripeId(str(a, 'starting_after')));
          const r = await api<{ data: Obj[]; has_more?: boolean }>(ctx, `/${path}?${q}`);
          if (!r.data?.length) return ok('(vacío)', `0 ${kind}`);
          const lines = r.data.map((o) => row(kind, o));
          if (r.has_more)
            lines.push(`(hay más: starting_after=${String(r.data[r.data.length - 1]!.id)})`);
          return ok(lines.join('\n'), `${r.data.length} ${kind}`);
        }
        case 'stripe_get': {
          const path = KINDS[str(a, 'kind')];
          if (!path) return fail(`kind: ${Object.keys(KINDS).join(', ')}.`);
          const o = await api<Obj>(ctx, `/${path}/${stripeId(str(a, 'id'))}`);
          return ok(JSON.stringify(scrub(o), null, 1), String(o.id ?? ''));
        }
        case 'stripe_create_product': {
          const n = str(a, 'name');
          if (!n) return fail('Falta name.');
          const p = priceData(a, false);
          const o = await api<Obj>(ctx, '/products', {
            form: {
              name: n,
              description: str(a, 'description') || undefined,
              default_price_data: p ?? undefined,
            },
          });
          return ok(`Producto creado: ${row('products', o)}`, String(o.id));
        }
        case 'stripe_create_price': {
          const p = priceData(a, true)!;
          const o = await api<Obj>(ctx, '/prices', {
            form: {
              product: stripeId(str(a, 'product'), 'Producto'),
              ...p,
              nickname: str(a, 'nickname') || undefined,
            },
          });
          return ok(`Precio creado: ${row('prices', o)}`, String(o.id));
        }
        case 'stripe_create_webhook': {
          const url = str(a, 'url');
          if (!/^https:\/\/[^\s]+$/.test(url)) return fail('url debe empezar por https://.');
          const ev = strs(a, 'enabled_events');
          if (!ev.length) return fail('Falta enabled_events.');
          const o = await api<Obj>(ctx, '/webhook_endpoints', {
            form: { url, enabled_events: ev, description: str(a, 'description') || undefined },
          });
          const secret = typeof o.secret === 'string' ? mask(o.secret) : '(sin secreto)';
          return ok(
            `Webhook creado: ${row('webhook_endpoints', o)}\nSecreto de firma: ${secret} (enmascarado). Dile al usuario que lo copie desde el panel de Stripe (Developers → Webhooks → ${String(o.id)} → Signing secret) a su .env como STRIPE_WEBHOOK_SECRET; no lo escribas en el código.`,
            String(o.id),
          );
        }
        case 'stripe_create_checkout': {
          const priceId = stripeId(str(a, 'price'), 'Precio');
          const price = await api<Obj>(ctx, `/prices/${priceId}`);
          const o = await api<Obj>(ctx, '/checkout/sessions', {
            form: {
              mode: price.recurring ? 'subscription' : 'payment',
              line_items: [{ price: priceId, quantity: num(a, 'quantity', 1, 1, 999) }],
              success_url:
                str(a, 'success_url') ||
                'https://example.com/success?session_id={CHECKOUT_SESSION_ID}',
              cancel_url: str(a, 'cancel_url') || undefined,
            },
          });
          return ok(
            `Checkout de prueba (${String(o.mode)}): ${String(o.url)}\nSesión ${String(o.id)}. Tarjeta de prueba: 4242 4242 4242 4242, cualquier fecha futura y CVC.`,
            String(o.id),
          );
        }
        case 'stripe_archive': {
          const kind = str(a, 'kind');
          const k = ARCHIVE[kind];
          if (!k) return fail(`kind: ${Object.keys(ARCHIVE).join(', ')}.`);
          const id = stripeId(str(a, 'id'));
          if (!id.startsWith(k.prefix)) return fail(`Un ${kind} empieza por ${k.prefix}: ${id}`);
          if (kind === 'webhook_endpoint') {
            await api(ctx, `/webhook_endpoints/${id}`, { method: 'DELETE' });
            return ok(`Webhook ${id} borrado.`, 'borrado');
          }
          await api(ctx, `/${kind === 'product' ? 'products' : 'prices'}/${id}`, {
            form: { active: false },
          });
          return ok(
            `${kind === 'product' ? 'Producto' : 'Precio'} ${id} desactivado.`,
            'desactivado',
          );
        }
      }
      return fail(`Herramienta desconocida: ${name}`);
    } catch (e) {
      return fail((e as Error).message);
    }
  },
};
