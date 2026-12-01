import { createContext, memo, useContext, useEffect, useRef, useState } from 'react';
import { registerFrame, type FrameHandle } from './widgetHub';
import { tn } from './notebookStrings';

/** Which notebook and cell an output belongs to (widget frames need both). */
export const NbOutputContext = createContext<{ path: string; uid: string } | null>(null);

/** The frame page (main.ts, registerNbFrameProtocol). */
const FRAME_URL = 'znb://frame/frame.html';

const stamps = new WeakMap<object, number>();
let nextStamp = 1;
/** A new frame for a new figure object (update_display_data replaces it). */
function stampOf(o: object): number {
  let s = stamps.get(o);
  if (!s) {
    s = nextStamp++;
    stamps.set(o, s);
  }
  return s;
}

/**
 * 0C.2: an ipywidgets view or a Plotly figure, drawn in a sandboxed iframe: scripts run there
 * with an opaque origin and no network, so they cannot touch the window (only postMessage,
 * answered by widgetHub.ts).
 */
export const OutputFrame = memo(function OutputFrame({ what }: { what: FrameHandle['what'] }) {
  const ctx = useContext(NbOutputContext);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(what.kind === 'plotly' ? 460 : 36);
  const [error, setError] = useState<string | null>(null);
  const key = what.kind === 'widget' ? what.modelId : `p${stampOf(what.figure)}`;
  const whatRef = useRef(what);
  whatRef.current = what;
  useEffect(() => {
    if (!ctx) return;
    setError(null);
    return registerFrame({
      win: () => frame.current?.contentWindow ?? null,
      path: ctx.path,
      uid: ctx.uid,
      what: whatRef.current,
      setHeight,
      setError,
    });
  }, [ctx?.path, ctx?.uid, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ctx) return <div className="nb-out-note">{tn('widget')}</div>;
  return (
    <div className="nb-frame-wrap">
      <iframe
        key={key}
        ref={frame}
        className="nb-frame"
        src={FRAME_URL}
        title={what.kind === 'plotly' ? tn('plotlyTitle') : tn('widgetTitle')}
        // Scripts only: no same origin (opaque), no popups, no forms, no top navigation.
        sandbox="allow-scripts"
        style={{ height }}
        data-kind={what.kind}
      />
      {error && (
        <div className="nb-out-note nb-frame-error" role="status">
          {tn('frameError', { message: error })}
        </div>
      )}
    </div>
  );
});
