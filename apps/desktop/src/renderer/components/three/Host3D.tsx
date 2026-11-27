/**
 * The always-mounted part of the 3D studio. C2: three.js and the studio itself are loaded the
 * first time the studio opens or the agent asks for a 3D render, not when the app starts.
 */
import { useEffect, useState } from 'react';
import { api } from '../../store';
import { lazyNamed } from '../../lazy';
import { Button } from '../../ui';
import { use3 } from './store3d';
import { t3 } from './strings3d';
import './studio3d.css';

// No skeleton while the code arrives: the studio floats over the app and comes in with its own
// animation (F5.2.5); a loading block in the page flow would flash in the wrong place.
const Studio3D = lazyNamed(() => import('./Studio3D'), 'Studio3D', null);

/** Longest the closing animation may take before the studio is unmounted anyway. */
const CLOSE_MAX_MS = 600;

let wired = false;
/** The agent's 3D tools work before the studio is first opened: forward its events, in order. */
function wireAgent3d(): void {
  if (wired) return;
  wired = true;
  api().on((ev) => {
    if (ev.type !== 'scene3d:agent' && ev.type !== 'scene3d:edit' && ev.type !== 'scene3d:imported')
      return;
    void import('./actions3d').then((m) => m.onAgent3dEvent(ev));
  });
}

export function Studio3DHost() {
  const open = use3((s) => s.open);
  useEffect(() => wireAgent3d(), []);
  const render = use3((s) => s.render);
  // Kept mounted after closing until its exit animation ends (F5.2.5).
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) return setMounted(true);
    const t = window.setTimeout(() => setMounted(false), CLOSE_MAX_MS);
    return () => window.clearTimeout(t);
  }, [open]);
  return (
    <>
      {(open || mounted) && (
        <div
          className="s3-host"
          data-out={open ? undefined : ''}
          data-min={!open && render ? '' : undefined}
          onAnimationEnd={(e) => {
            if (!open && e.target === e.currentTarget.firstElementChild) setMounted(false);
          }}
        >
          <Studio3D />
        </div>
      )}
      {!open && render && <RenderPill />}
    </>
  );
}

function RenderPill() {
  const r = use3((s) => s.render)!;
  return (
    <div className="s3-pill" role="status">
      <span>{r.label}</span>
      <Button size="sm" onClick={r.cancel}>
        {t3('cancel')}
      </Button>
    </div>
  );
}
