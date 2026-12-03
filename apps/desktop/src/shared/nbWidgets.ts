/**
 * 0C.2: interactive outputs of notebooks — ipywidgets (comm messages) and Plotly figures.
 *
 * The kernel talks to its widgets through "comms" (Jupyter messaging): comm_open creates a
 * widget model with its state, comm_msg updates it (both ways), comm_close ends it. Main keeps
 * the latest state of every widget of a notebook (WidgetStore), so any view that opens later
 * (a scrolled-in output, a reloaded window) can rebuild the models, and it routes the outputs a
 * widget `Output` captures (`with out: print(…)`) into that widget instead of the cell.
 *
 * The widgets and the Plotly charts are drawn inside a sandboxed iframe (opaque origin, no
 * network): kernel-provided JavaScript never runs in the window. The frame only talks to the
 * window by postMessage (FrameToHost / HostToFrame below), and the window only forwards comm
 * messages of widgets that exist in that notebook.
 *
 * Pure: no Node and no DOM, so main, the renderer, the frame and the tests share it.
 */
import { applyIopub, parseOutput, serializeOutput } from './notebook.js';
import type { Json, JsonObject, KernelMessage, OutputState } from './notebook.js';

export const WIDGET_VIEW_MIME = 'application/vnd.jupyter.widget-view+json';
export const WIDGET_STATE_MIME = 'application/vnd.jupyter.widget-state+json';
export const PLOTLY_MIME = 'application/vnd.plotly.v1+json';
/** The comm target of ipywidgets models (the only one the window forwards). */
export const WIDGET_TARGET = 'jupyter.widget';

const isObj = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// ------------------------------------------------------------------ binary frames

/**
 * A binary WebSocket frame of Jupyter Server (the default, "legacy" protocol): a big-endian
 * uint32 count n, n uint32 offsets, then the message JSON (UTF-8) and its n-1 binary buffers.
 * Widgets use it for bytes in their state (Image.value, arrays). Null when it is malformed.
 */
export function decodeWsBinary(
  data: ArrayBuffer | Uint8Array,
): { msg: KernelMessage; buffers: Uint8Array[] } | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(0);
  if (n < 1 || n > 10_000 || 4 * (n + 1) > bytes.byteLength) return null;
  const offsets: number[] = [];
  for (let i = 0; i < n; i++) offsets.push(view.getUint32(4 * (i + 1)));
  offsets.push(bytes.byteLength);
  for (let i = 0; i < n; i++)
    if (offsets[i]! < 4 * (n + 1) || offsets[i]! > offsets[i + 1]!) return null;
  const parts = offsets.slice(0, n).map((start, i) => bytes.slice(start, offsets[i + 1]));
  try {
    const msg = JSON.parse(new TextDecoder().decode(parts[0])) as KernelMessage;
    return isObj(msg) ? { msg, buffers: parts.slice(1) } : null;
  } catch {
    return null;
  }
}

/** The binary frame of a message with buffers (the inverse of decodeWsBinary). */
export function encodeWsBinary(
  msg: object,
  buffers: readonly Uint8Array[],
): Uint8Array<ArrayBuffer> {
  const parts = [new TextEncoder().encode(JSON.stringify(msg)), ...buffers];
  const head = 4 * (parts.length + 1);
  const total = head + parts.reduce((a, p) => a + p.byteLength, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, parts.length);
  let at = head;
  parts.forEach((p, i) => {
    view.setUint32(4 * (i + 1), at);
    out.set(p, at);
    at += p.byteLength;
  });
  return out;
}

// ------------------------------------------------------------------ widget state

/** One widget model as the frame rebuilds it (a comm_open with the latest state). */
export interface WidgetSnapshot {
  commId: string;
  target: string;
  /** `{ state, buffer_paths }` as in a comm_open. */
  data: JsonObject;
  metadata: JsonObject;
  buffers: Uint8Array[];
}

interface Entry {
  target: string;
  state: JsonObject;
  metadata: JsonObject;
  /** JSON of the buffer path -> its bytes. */
  buffers: Map<string, { path: Json[]; bytes: Uint8Array }>;
  /** Output widgets: what they captured (kept with clear_output(wait) pending). */
  capture?: OutputState;
}

/** Most widgets of one notebook kept (a runaway loop creating widgets must not eat memory). */
const MAX_WIDGETS = 5000;

function bufferPaths(data: JsonObject): Json[][] {
  const p = data.buffer_paths;
  return Array.isArray(p) ? p.filter((x): x is Json[] => Array.isArray(x)) : [];
}

/** The latest state of every widget of one notebook's kernel. */
export class WidgetStore {
  private readonly models = new Map<string, Entry>();

  get size(): number {
    return this.models.size;
  }

  has(commId: string): boolean {
    return this.models.has(commId);
  }

  /** comm_open (from the kernel). Only ipywidgets models are kept. */
  open(content: JsonObject, metadata: JsonObject, buffers: readonly Uint8Array[]): boolean {
    const id = content.comm_id;
    if (typeof id !== 'string' || content.target_name !== WIDGET_TARGET) return false;
    if (!this.models.has(id) && this.models.size >= MAX_WIDGETS) return false;
    const data = isObj(content.data) ? content.data : {};
    const e: Entry = {
      target: WIDGET_TARGET,
      state: isObj(data.state) ? { ...data.state } : {},
      metadata: { ...metadata },
      buffers: new Map(),
    };
    this.models.set(id, e);
    this.putBuffers(e, bufferPaths(data), buffers);
    return true;
  }

  /** comm_msg (either way): `update` / `echo_update` change the state; others pass through. */
  message(content: JsonObject, buffers: readonly Uint8Array[]): void {
    const id = content.comm_id;
    const e = typeof id === 'string' ? this.models.get(id) : undefined;
    const data = isObj(content.data) ? content.data : null;
    if (!e || !data) return;
    if (data.method !== 'update' && data.method !== 'echo_update') return;
    if (!isObj(data.state)) return;
    for (const [k, v] of Object.entries(data.state)) e.state[k] = v;
    this.putBuffers(e, bufferPaths(data), buffers);
  }

  close(commId: string): void {
    this.models.delete(commId);
  }

  clear(): void {
    this.models.clear();
  }

  private putBuffers(e: Entry, paths: Json[][], buffers: readonly Uint8Array[]): void {
    paths.forEach((path, i) => {
      const bytes = buffers[i];
      if (!bytes) return;
      e.buffers.set(JSON.stringify(path), { path, bytes });
      // The value lives in the buffer: drop a stale copy from the JSON state.
      if (path.length === 1 && typeof path[0] === 'string') delete e.state[path[0]];
    });
  }

  /** Every model, oldest first (children before the boxes that hold them). */
  snapshot(): WidgetSnapshot[] {
    return [...this.models].map(([commId, e]) => {
      const bufs = [...e.buffers.values()];
      return {
        commId,
        target: e.target,
        data: { state: e.state, buffer_paths: bufs.map((b) => b.path) },
        metadata: e.metadata,
        buffers: bufs.map((b) => b.bytes),
      };
    });
  }

  state(commId: string): JsonObject | null {
    return this.models.get(commId)?.state ?? null;
  }

  /**
   * The Output widget capturing the outputs of a request (its `msg_id` is set to the request
   * while the kernel is inside `with out:`), or null.
   */
  capturing(parentMsgId: string | undefined): string | null {
    if (!parentMsgId) return null;
    for (const [id, e] of this.models)
      if (e.state._model_name === 'OutputModel' && e.state.msg_id === parentMsgId) return id;
    return null;
  }

  /**
   * Adds an iopub output (stream, display_data, error, clear_output…) to an Output widget.
   * Returns the comm_msg content that tells the views about its new `outputs`, or null when
   * nothing changed.
   */
  capture(commId: string, msgType: string, content: JsonObject): JsonObject | null {
    const e = this.models.get(commId);
    if (!e) return null;
    const prev: OutputState = e.capture ?? {
      outputs: (Array.isArray(e.state.outputs) ? e.state.outputs : [])
        .map(parseOutput)
        .filter((o): o is NonNullable<typeof o> => o !== null),
      clearPending: false,
    };
    const next = applyIopub(prev, msgType, content);
    e.capture = next;
    if (next.outputs === prev.outputs) return null;
    const outputs = next.outputs.map(serializeOutput);
    e.state.outputs = outputs;
    return { comm_id: commId, data: { method: 'update', state: { outputs }, buffer_paths: [] } };
  }
}

/** iopub messages that are outputs (what an Output widget captures). */
export const OUTPUT_MSGS = new Set([
  'stream',
  'display_data',
  'execute_result',
  'error',
  'clear_output',
  'update_display_data',
]);

// ------------------------------------------------------------------ what an output needs

/** The model id of a widget output (`{"model_id": …}`), or null. */
export function widgetModelId(data: JsonObject): string | null {
  const v = data[WIDGET_VIEW_MIME];
  return isObj(v) && typeof v.model_id === 'string' && v.model_id ? v.model_id : null;
}

/** A Plotly figure (`{data, layout, config}`) of an output, or null. */
export function plotlyFigure(data: JsonObject): JsonObject | null {
  const v = data[PLOTLY_MIME];
  return isObj(v) && Array.isArray(v.data) ? v : null;
}

/** A Plotly figure in words, for the AI: «[Plotly chart "Ventas": 1 trace (bar)]». */
export function plotlySummary(fig: JsonObject): string {
  const traces = Array.isArray(fig.data) ? fig.data : [];
  const kinds = [
    ...new Set(traces.map((t) => (isObj(t) && typeof t.type === 'string' ? t.type : 'scatter'))),
  ];
  const layout = isObj(fig.layout) ? fig.layout : {};
  const t = layout.title;
  const title = typeof t === 'string' ? t : isObj(t) && typeof t.text === 'string' ? t.text : '';
  const n = traces.length;
  return `[Plotly chart${title ? ` "${title.slice(0, 120)}"` : ''}: ${n} trace${n === 1 ? '' : 's'}${
    kinds.length ? ` (${kinds.join(', ')})` : ''
  }]`;
}

/**
 * Widget state saved in the notebook (JupyterLab's "Save widget state"):
 * metadata.widgets["application/vnd.jupyter.widget-state+json"].state = { id: {model_name,
 * model_module, model_module_version, state} }. As snapshots, to draw them without a kernel.
 */
export function savedWidgetState(nbMetadata: JsonObject): WidgetSnapshot[] {
  const w = nbMetadata.widgets;
  const s = isObj(w) ? w[WIDGET_STATE_MIME] : undefined;
  const models = isObj(s) && isObj(s.state) ? s.state : null;
  if (!models) return [];
  const out: WidgetSnapshot[] = [];
  for (const [commId, m] of Object.entries(models)) {
    if (!isObj(m) || !isObj(m.state)) continue;
    const state: JsonObject = { ...m.state };
    if (typeof m.model_name === 'string') state._model_name = m.model_name;
    if (typeof m.model_module === 'string') state._model_module = m.model_module;
    if (typeof m.model_module_version === 'string')
      state._model_module_version = m.model_module_version;
    if (typeof state._model_name !== 'string') continue;
    out.push({
      commId,
      target: WIDGET_TARGET,
      data: { state, buffer_paths: [] },
      metadata: { version: '2.1.0' },
      buffers: [],
    });
    if (out.length >= MAX_WIDGETS) break;
  }
  return out;
}

// ------------------------------------------------------------------ frame <-> window

/** Colors and font of the window, so the frame looks like the rest of the editor. */
export interface FrameTheme {
  dark: boolean;
  bg: string;
  fg: string;
  muted: string;
  border: string;
  accent: string;
  inputBg: string;
  font: string;
  mono: string;
  /** Language of the interface (the frame's own few messages). */
  lang: string;
}

export type FrameInit =
  | { kind: 'plotly'; figure: JsonObject; theme: FrameTheme }
  | {
      kind: 'widget';
      modelId: string;
      models: WidgetSnapshot[];
      /** False: drawn from the saved state (no kernel), the controls do nothing. */
      live: boolean;
      theme: FrameTheme;
    };

/** Messages of the frame to the window. All carry `zw: 1`. */
export type FrameToHost =
  | { zw: 1; t: 'ready' }
  | { zw: 1; t: 'size'; h: number }
  /** A widget sends a comm_msg to the kernel; `ref` matches the iopub that comes back. */
  | { zw: 1; t: 'send'; ref: number; commId: string; data: JsonObject; buffers: Uint8Array[] }
  | { zw: 1; t: 'error'; message: string };

/** Messages of the window to the frame. */
export type HostToFrame =
  | { zw: 1; t: 'init'; init: FrameInit }
  | {
      zw: 1;
      t: 'comm';
      msgType: 'comm_open' | 'comm_msg' | 'comm_close';
      content: JsonObject;
      metadata: JsonObject;
      buffers: Uint8Array[];
    }
  /** An iopub message caused by one of the frame's sends (status drives the widget throttle). */
  | { zw: 1; t: 'iopub'; ref: number; msgType: string; content: JsonObject }
  | { zw: 1; t: 'theme'; theme: FrameTheme }
  | { zw: 1; t: 'dead' };

/** A message without its `zw` tag (what the senders build). */
export type Untagged<T> = T extends unknown ? Omit<T, 'zw'> : never;

/** Whether a postMessage payload is a message of the frame protocol (shape check only). */
export function isFrameMessage(v: unknown): v is FrameToHost {
  if (!isObj(v as Json) || (v as JsonObject).zw !== 1) return false;
  const m = v as Record<string, unknown>;
  switch (m.t) {
    case 'ready':
      return true;
    case 'size':
      return typeof m.h === 'number' && Number.isFinite(m.h);
    case 'send':
      return (
        typeof m.ref === 'number' &&
        typeof m.commId === 'string' &&
        isObj(m.data as Json) &&
        Array.isArray(m.buffers) &&
        m.buffers.every((b) => b instanceof Uint8Array)
      );
    case 'error':
      return typeof m.message === 'string';
    default:
      return false;
  }
}

/** Tallest a frame grows to (px); taller content scrolls inside. */
export const MAX_FRAME_HEIGHT = 2000;
