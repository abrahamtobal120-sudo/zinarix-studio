import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { isStudioFile } from '../components/video/videoCommands';
import { getV as getVideo, openStudio } from '../components/video/videoStore';
import { t } from '../i18n';
import { api, openDropped } from '../store';

/** While a drag is over the window the browser sends `dragover` every few dozen ms, even with
 *  the pointer still. When none came for this long, the drag ended somewhere the window never
 *  heard of (Esc, a release outside, a lost `dragleave`) and the veil goes. */
export const DROP_IDLE_MS = 1000;

/** What the overlay shows: nothing, a drag over the window, the drop that just landed (the box
 *  pops and the veil fades), or the veil fading after the drag left. */
export type DropPhase = 'idle' | 'over' | 'dropped' | 'leaving';

/** A `dragleave` whose point lies on or past the edge of the window: the drag left it. */
export function leftWindow(x: number, y: number, w: number, h: number): boolean {
  return x <= 0 || y <= 0 || x >= w || y >= h;
}

/** Drop a folder (or a file) anywhere in the window to open it. Capture phase so the editor
 *  does not swallow the drop as text. Own component: the "dragging" state re-renders only
 *  the overlay. */
export function DropOverlay() {
  const [phase, setPhase] = useState<DropPhase>('idle');
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  useEffect(() => {
    let depth = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      depth = 0;
      clearTimeout(idle);
      if (phaseRef.current === 'over') setPhase('leaving');
    };
    const arm = () => {
      clearTimeout(idle);
      idle = setTimeout(hide, DROP_IDLE_MS);
    };
    // Images dropped on the chat's message box are attachments (Chat.tsx), not a folder to open.
    const onChatBox = (e: DragEvent) =>
      e.target instanceof Element &&
      Boolean(e.target.closest('.chat-input')) &&
      [...(e.dataTransfer?.items ?? [])].some(
        (i) => i.kind === 'file' && i.type.startsWith('image/'),
      );
    // Video Studio takes its own drops (media library, timeline).
    const onStudio = () => {
      const v = getVideo();
      return v.open && !v.minimized;
    };
    const hasFiles = (e: DragEvent) =>
      Boolean(e.dataTransfer?.types.includes('Files')) && !onChatBox(e) && !onStudio();
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      arm();
      setPhase('over');
    };
    const leave = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      // Out of the window: gone at once, whatever the count says.
      if (leftWindow(e.clientX, e.clientY, window.innerWidth, window.innerHeight)) {
        hide();
        return;
      }
      // Counted like `enter` (the chat box and Video Studio count for neither).
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) hide();
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      arm();
      // Back from the chat box (or after the veil started fading): show it again.
      if (phaseRef.current !== 'over' && phaseRef.current !== 'dropped') setPhase('over');
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) {
        hide();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      clearTimeout(idle);
      setPhase('dropped');
      const file = e.dataTransfer?.files[0];
      if (!file) return;
      const path = api().app.pathForFile(file);
      // A video, an audio file or a video project opens Video Studio.
      if (path && isStudioFile(path)) void openStudio(path);
      else if (path) void openDropped(path);
    };
    window.addEventListener('dragenter', enter, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('dragover', over, true);
    window.addEventListener('drop', drop, true);
    return () => {
      clearTimeout(idle);
      window.removeEventListener('dragenter', enter, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('drop', drop, true);
    };
  }, []);
  // The exit animations end the overlay; a timer backs them up (a hidden window may never
  // finish an animation), so the veil can never stay.
  useEffect(() => {
    if (phase !== 'dropped' && phase !== 'leaving') return;
    const id = setTimeout(() => setPhase('idle'), 800);
    return () => clearTimeout(id);
  }, [phase]);
  if (phase === 'idle') return null;
  return (
    <div
      className={`drop-overlay is-${phase}`}
      data-phase={phase}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && e.animationName === 'm-fade-out') setPhase('idle');
      }}
    >
      <div className="drop-box">
        <div className="drop-icon">
          <Icon name="folder" size={30} />
        </div>
        {t('dropRelease')}
      </div>
    </div>
  );
}
