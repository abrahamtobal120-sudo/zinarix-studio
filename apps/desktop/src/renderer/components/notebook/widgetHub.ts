import { api } from '../../store';
import {
  isFrameMessage,
  MAX_FRAME_HEIGHT,
  OUTPUT_MSGS,
  savedWidgetState,
  type FrameInit,
  type FrameTheme,
  type HostToFrame,
  type Untagged,
} from '../../../shared/nbWidgets';
import type { JsonObject, NotebookEvent } from '../../../shared/notebook';
import { appendWidgetOutput, notebookMetadata } from './notebookModel';

/**
 * 0C.2: the window side of the widget / Plotly frames (components/notebook/WidgetFrame.tsx).
 *
 * Each interactive output is its own sandboxed iframe (opaque origin, no network). This hub
 * is the only thing that talks to them: it answers their `ready` with what to draw, sends the
 * kernel's comm messages of their notebook to every frame of that notebook, forwards a frame's
 * comm_msg to the kernel (main checks the widget exists there) and passes the iopub that
 * comes back (status for the widgets' throttle; prints of callbacks go to the cell).
 */

export interface FrameHandle {
  /** The iframe's window (to match postMessage sources). */
  win: () => Window | null;
  path: string;
  /** Cell that shows the output (prints of its widgets' callbacks are added there). */
  uid: string;
  what: { kind: 'plotly'; figure: JsonObject } | { kind: 'widget'; modelId: string };
  setHeight: (h: number) => void;
  setError: (message: string) => void;
}

const frames = new Set<FrameHandle>();
/** msg_id of a frame's comm_msg -> the frame and its ref. */
const sent = new Map<string, { frame: FrameHandle; ref: number }>();
/** iopub that came back before the IPC call that sent the message returned. */
const early = new Map<string, Extract<NotebookEvent, { kind: 'commIopub' }>[]>();
/** Paths whose kernel is running (widgets are live), from the kernel events. */
const liveKernels = new Set<string>();

function post(f: FrameHandle, m: Untagged<HostToFrame>): void {
  // The frame has an opaque origin ("null"): '*' is the only target that reaches it. Nothing
  // sent here is secret to it (widget state and outputs of its own notebook).
  f.win()?.postMessage({ zw: 1, ...m }, '*');
}

/** Colors of the editor, read from its CSS variables. */
export function frameTheme(): FrameTheme {
  const cs = getComputedStyle(document.body);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const bg = v('--bg', cs.backgroundColor || '#ffffff');
  const rgb = /\d+(\.\d+)?/g;
  const probe = document.createElement('span');
  probe.style.color = bg;
  document.body.append(probe);
  const [r = 255, g = 255, b = 255] = (getComputedStyle(probe).color.match(rgb) ?? []).map(Number);
  probe.remove();
  return {
    dark: 0.2126 * r + 0.7152 * g + 0.0722 * b < 128,
    bg,
    fg: v('--fg', cs.color || '#222222'),
    muted: v('--fg-dim', '#777777'),
    border: v('--border', '#cccccc'),
    accent: v('--accent', '#3b82f6'),
    inputBg: v('--bg-2', bg),
    font: cs.fontFamily || 'system-ui, sans-serif',
    mono: v('--font-mono', 'monospace'),
    lang: document.documentElement.lang || 'es',
  };
}

async function initOf(f: FrameHandle): Promise<FrameInit> {
  const theme = frameTheme();
  if (f.what.kind === 'plotly') return { kind: 'plotly', figure: f.what.figure, theme };
  const modelId = f.what.modelId;
  const models = await api()
    .notebook.widgets(f.path)
    .catch(() => []);
  if (models.some((m) => m.commId === modelId) || liveKernels.has(f.path))
    return { kind: 'widget', modelId, models, live: true, theme };
  // No kernel (a notebook just opened): the state JupyterLab saved in the file, if any.
  return {
    kind: 'widget',
    modelId,
    models: savedWidgetState(notebookMetadata(f.path)),
    live: false,
    theme,
  };
}

function deliverIopub(e: Extract<NotebookEvent, { kind: 'commIopub' }>): void {
  const s = sent.get(e.parentId);
  if (!s) {
    const list = early.get(e.parentId) ?? [];
    if (list.length < 200) list.push(e);
    early.set(e.parentId, list);
    setTimeout(() => early.delete(e.parentId), 30_000);
    return;
  }
  if (frames.has(s.frame))
    post(s.frame, { t: 'iopub', ref: s.ref, msgType: e.msgType, content: e.content });
  // A callback's print (no Output widget around it): shown in the widget's cell.
  if (OUTPUT_MSGS.has(e.msgType))
    appendWidgetOutput(s.frame.path, s.frame.uid, e.msgType, e.content);
  if (e.msgType === 'status' && e.content.execution_state === 'idle') sent.delete(e.parentId);
}

function onKernelEvent(e: NotebookEvent): void {
  if (e.kind === 'kernel') {
    if (e.state === 'dead' || e.state === 'restarting') {
      liveKernels.delete(e.path);
      for (const f of frames)
        if (f.path === e.path && f.what.kind === 'widget') post(f, { t: 'dead' });
    } else liveKernels.add(e.path);
    return;
  }
  if (e.kind === 'comm') {
    for (const f of frames)
      if (f.path === e.path && f.what.kind === 'widget')
        post(f, {
          t: 'comm',
          msgType: e.msgType,
          content: e.content,
          metadata: e.metadata,
          buffers: e.buffers,
        });
    return;
  }
  if (e.kind === 'commIopub') deliverIopub(e);
}

function onFrameMessage(ev: MessageEvent): void {
  if (!ev.source) return;
  let f: FrameHandle | undefined;
  for (const x of frames) if (x.win() === ev.source) f = x;
  if (!f || !isFrameMessage(ev.data)) return;
  const m = ev.data;
  const frame = f;
  if (m.t === 'ready') {
    void initOf(frame).then((init) => frames.has(frame) && post(frame, { t: 'init', init }));
  } else if (m.t === 'size') {
    frame.setHeight(Math.max(0, Math.min(MAX_FRAME_HEIGHT, Math.round(m.h))));
  } else if (m.t === 'error') {
    frame.setError(m.message.slice(0, 500));
  } else if (m.t === 'send') {
    if (frame.what.kind !== 'widget') return;
    const { ref, commId, data, buffers } = m;
    void api()
      .notebook.commSend(frame.path, commId, data, buffers)
      .then((msgId) => {
        sent.set(msgId, { frame, ref });
        for (const e of early.get(msgId) ?? []) deliverIopub(e);
        early.delete(msgId);
        // The same model shown in other outputs follows at once (the kernel echoes it too).
        for (const o of frames)
          if (o !== frame && o.path === frame.path && o.what.kind === 'widget')
            post(o, {
              t: 'comm',
              msgType: 'comm_msg',
              content: { comm_id: commId, data },
              metadata: {},
              buffers,
            });
      })
      .catch(() => {
        // No kernel any more: free the widget's message throttle.
        post(frame, {
          t: 'iopub',
          ref,
          msgType: 'status',
          content: { execution_state: 'idle' },
        });
      });
  }
}

let installed = false;
function install(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('message', onFrameMessage);
  api().on((ev) => {
    if (ev.type === 'notebook') onKernelEvent(ev.event);
  });
  // A theme change (Settings) recolors the frames.
  new MutationObserver(() => {
    const theme = frameTheme();
    for (const f of frames) post(f, { t: 'theme', theme });
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'class', 'style'],
  });
}

/** Registers a frame; returns the function that unregisters it. */
export function registerFrame(f: FrameHandle): () => void {
  install();
  frames.add(f);
  return () => {
    frames.delete(f);
    for (const [id, s] of sent) if (s.frame === f) sent.delete(id);
  };
}
