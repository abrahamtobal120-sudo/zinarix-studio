import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { defaultKeys } from '../commands';
import { Icon } from '../components/Icon';
import { api, setState, syncChrome, useStore } from '../store';
import { Button, Kbd } from '../ui';
import { tl } from './i18nLayout';

/** Rediseño F3.1.4: the command center pill, at most this wide. */
export const PILL_MAX = 440;
/** Narrower than this it hides (the title stays as the bar's tooltip). */
export const PILL_MIN = 140;
/** Narrower than this it drops the shortcut. */
export const PILL_COMPACT = 260;
/** Room kept between the pill and the menus, or − □ ×. */
const PILL_GAP = 8;

/**
 * Where the pill goes in a bar `barW` wide whose free stretch runs from `left` to `right`
 * (after the menus, before − □ ×): centered on the window when it fits, pushed aside when not,
 * narrower when the stretch is short and null (hidden) when it is shorter than PILL_MIN.
 */
export function pillPlace(
  barW: number,
  left: number,
  right: number,
): { x: number; w: number } | null {
  const w = Math.min(PILL_MAX, right - left);
  if (w < PILL_MIN) return null;
  const x = Math.min(right - w, Math.max(left, Math.round(barW / 2 - w / 2)));
  return { x, w };
}

/**
 * Fase 18: the window's own title bar. The system draws − □ × at the right (Windows, Linux)
 * or the traffic lights at the left (macOS); the menus are the app menu of main, opened
 * below their label, so their shortcuts keep working as before.
 */
export function TitleBar() {
  const mac = api().app.platform === 'darwin';
  const workspace = useStore((s) => s.workspace);
  const [menus, setMenus] = useState<string[]>([]);
  const bar = useRef<HTMLElement>(null);
  const [place, setPlace] = useState<{ x: number; w: number } | null>(null);
  const customKeys = useStore((s) => s.prefs.keybindings.palette);
  const paletteKeys = useMemo(() => customKeys ?? defaultKeys().palette ?? '', [customKeys]);

  // The free stretch of the bar changes with the window, the menus and − □ × (env() padding).
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const before = el.querySelector('.titlebar-menus') ?? el.querySelector('.titlebar-logo');
      const end = before ? before.getBoundingClientRect().right - box.left : 0;
      const left = Math.max(parseFloat(cs.paddingLeft) || 0, end) + PILL_GAP;
      const right = el.clientWidth - (parseFloat(cs.paddingRight) || 0) - PILL_GAP;
      const next = pillPlace(el.clientWidth, left, right);
      setPlace((p) => (p?.x === next?.x && p?.w === next?.w ? p : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const m = el.querySelector('.titlebar-menus');
    if (m) ro.observe(m);
    return () => ro.disconnect();
  }, [menus.length]);

  useEffect(() => {
    if (mac) return;
    void api()
      .app.menuBar()
      .then(setMenus)
      .catch(() => setMenus([]));
  }, [mac]);

  // High contrast turned on or off in the system: main takes Mica off (or puts it back).
  useEffect(() => {
    const mq = matchMedia('(forced-colors: active)');
    const on = () => void syncChrome();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  // Alt pressed and released alone focuses the menus, like a native menu bar.
  useEffect(() => {
    if (mac) return;
    let alone = false;
    const down = (e: KeyboardEvent) => {
      alone = e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.metaKey;
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !alone) return;
      alone = false;
      const first = bar.current?.querySelector<HTMLButtonElement>('.titlebar-menu');
      if (!first) return;
      if (bar.current?.contains(document.activeElement))
        (document.activeElement as HTMLElement).blur();
      else first.focus();
    };
    const cancel = () => (alone = false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('mousedown', cancel, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('mousedown', cancel, true);
    };
  }, [mac]);

  const open = (i: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    void api().app.popupMenu(i, r.left, r.bottom);
  };

  const onKey = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const items = [...(bar.current?.querySelectorAll<HTMLButtonElement>('.titlebar-menu') ?? [])];
    const go = (n: number) => items[(n + items.length) % items.length]?.focus();
    if (e.key === 'Escape') return e.currentTarget.blur();
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) {
      e.preventDefault();
      go(i + step);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      open(i, e.currentTarget);
    }
  };

  const title = workspace
    ? `${workspace.name}${workspace.branch ? ` · ${workspace.branch}` : ''}`
    : 'Varen Studio';

  return (
    <header
      className={mac ? 'titlebar mac' : 'titlebar'}
      ref={bar}
      aria-label={tl('lyTitleBar')}
      title={place ? undefined : title}
    >
      {!mac && <img className="titlebar-logo" src="./logo.svg" alt="" />}
      {menus.length > 0 && (
        <div className="titlebar-menus" role="menubar" aria-label={tl('lyMenuBar')}>
          {menus.map((label, i) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              className="titlebar-menu"
              tabIndex={i === 0 ? 0 : -1}
              onClick={(e) => open(i, e.currentTarget)}
              onKeyDown={(e) => onKey(e, i)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {place && (
        <Button
          variant="ghost"
          size="sm"
          className={place.w < PILL_COMPACT ? 'titlebar-pill compact' : 'titlebar-pill'}
          style={{ left: place.x, width: place.w }}
          aria-label={`${title} · ${tl('lyCommandCenter')}`}
          aria-keyshortcuts={paletteKeys ? paletteKeys.replace(/⌘/g, 'Meta') : undefined}
          title={workspace?.root}
          start={<Icon name="search" size={14} />}
          onClick={() => setState({ modal: { kind: 'palette' } })}
        >
          {/* Folder strong, branch dim (it truncates first); the text reads "name · branch". */}
          <span className="titlebar-pill-text">
            {workspace ? (
              <>
                <span className="titlebar-pill-repo">{workspace.name}</span>
                {workspace.branch && (
                  <>
                    <span className="titlebar-pill-sep"> · </span>
                    <span className="titlebar-pill-branch">{workspace.branch}</span>
                  </>
                )}
              </>
            ) : (
              title
            )}
          </span>
          {paletteKeys && place.w >= PILL_COMPACT && (
            <Kbd keys={paletteKeys} className="titlebar-pill-kbd" />
          )}
        </Button>
      )}
    </header>
  );
}
