/**
 * Fase 1B (plan de funciones): background removal and upscaling on Replicate, for more quality
 * than the local models. Same flow as the 3D generator (studio3d/gen3d.ts): read the model's
 * latest version and input schema, create a prediction, poll it, download the picture.
 */
import { request, requestJson, type ProviderConfig } from '@omni/providers';
import type { InputProps } from '../../shared/gen3d.js';
import {
  CLOUD_IMAGE_MAX,
  CLOUD_IMAGE_MODELS,
  IMAGE_CLOUD_PROVIDER,
  cloudInput,
  imageUrlOf,
  type CloudImageTask,
} from '../../shared/imageCloud.js';

interface Prediction {
  id?: string;
  status?: string;
  output?: unknown;
  error?: unknown;
  urls?: { get?: string; cancel?: string };
}

/** What the service needs of the core (a fake in the tests). */
export interface CloudCore {
  connectedProviders(): Promise<{ id: string }[]>;
  providerConfig(id: string): Promise<ProviderConfig>;
}

const MAX_MS = 10 * 60_000;
const MAX_RESULT = 200 * 1024 * 1024;

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new Error('Cancelado.'));
      },
      { once: true },
    );
  });

export class ImageCloudService {
  constructor(
    private readonly core: CloudCore,
    /** Poll interval (short in the tests). */
    private readonly pollMs = 1500,
  ) {}

  async connected(): Promise<boolean> {
    return (await this.core.connectedProviders()).some((p) => p.id === IMAGE_CLOUD_PROVIDER);
  }

  /** Runs one task on a picture (PNG/JPEG/WebP bytes); returns the result's bytes. */
  async run(
    task: CloudImageTask,
    image: Uint8Array,
    mime: string,
    opts: { scale?: number; faces?: boolean } = {},
    signal?: AbortSignal,
    progress: (stage: 'sending' | 'waiting' | 'downloading') => void = () => {},
  ): Promise<{ bytes: Uint8Array; model: string; ms: number }> {
    if (!(await this.connected()))
      throw new Error('Replicate no está conectado. Agrégalo en Ajustes → Proveedores.');
    if (image.length > CLOUD_IMAGE_MAX) throw new Error('La imagen pasa de 20 MB.');
    const model = CLOUD_IMAGE_MODELS[task];
    const cfg = await this.core.providerConfig(IMAGE_CLOUD_PROVIDER);
    const started = Date.now();
    progress('sending');
    const [owner, name] = model.id.split('/') as [string, string];
    const info = await requestJson<{
      latest_version?: { id?: string; openapi_schema?: unknown } | null;
    }>(cfg, { path: `/models/${owner}/${name}`, signal }).catch(() => null);
    const props = (
      info?.latest_version?.openapi_schema as
        { components?: { schemas?: { Input?: { properties?: InputProps } } } } | undefined
    )?.components?.schemas?.Input?.properties;
    const dataUrl = `data:${mime};base64,${Buffer.from(image).toString('base64')}`;
    const input = cloudInput(props, task, dataUrl, opts);
    const version = info?.latest_version?.id;
    let pred = await requestJson<Prediction>(cfg, {
      method: 'POST',
      path: version ? '/predictions' : `/models/${owner}/${name}/predictions`,
      body: version ? { version, input } : { input },
      signal,
    });
    let cancelUrl = pred.urls?.cancel;
    try {
      const getUrl = pred.urls?.get ?? (pred.id ? `/predictions/${pred.id}` : undefined);
      if (!getUrl) throw new Error('Replicate no devolvió la predicción.');
      while (!['succeeded', 'failed', 'canceled', 'aborted'].includes(pred.status ?? '')) {
        if (Date.now() - started > MAX_MS) throw new Error('Replicate tardó más de 10 minutos.');
        await sleep(this.pollMs, signal);
        progress('waiting');
        pred = await requestJson<Prediction>(cfg, { path: getUrl, signal });
      }
      cancelUrl = undefined;
      if (pred.status !== 'succeeded')
        throw new Error(
          typeof pred.error === 'string' && pred.error
            ? pred.error.slice(0, 500)
            : `Replicate terminó como "${pred.status}".`,
        );
      const url = imageUrlOf(pred.output);
      if (!url) throw new Error('La respuesta de Replicate no trae una imagen.');
      progress('downloading');
      const res =
        new URL(url).host === new URL(cfg.baseUrl).host
          ? await request(cfg, { path: url, signal })
          : await (cfg.fetch ?? fetch)(url, { signal, redirect: 'follow' });
      if (!res.ok) throw new Error(`No se pudo descargar el resultado (HTTP ${res.status}).`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_RESULT) throw new Error('El resultado pasa de 200 MB.');
      if (!bytes.length) throw new Error('Replicate devolvió una imagen vacía.');
      return { bytes, model: model.id, ms: Date.now() - started };
    } catch (e) {
      if (signal?.aborted && cancelUrl)
        await request(cfg, { method: 'POST', path: cancelUrl }).catch(() => {});
      throw signal?.aborted ? new Error('Cancelado.') : e;
    }
  }
}
