import { useEffect, useState } from 'react';
import { mediaLabel, type MediaItem, type MediaKind } from '../../../shared/video';
import { api } from '../../store';
import { Button } from '../../ui';
import { Icon, type IconName } from '../Icon';
import { GeneratePanel } from './GeneratePanel';
import { tg } from './generateStrings';
import { fmtBytes, fmtDuration, tv } from './strings';
import {
  addToTimeline,
  importPaths,
  overlayToTimeline,
  relinkMedia,
  removeMedia,
  setV,
  useV,
} from './videoStore';
import { t4 } from './fase4Strings';
import { cancelProxy, makeProxy, needsProxy } from './proxies';
import { RecordDialog } from './RecordDialog';
import { useRec } from './screenRecord';
import './fase4.css';

export const MEDIA_DRAG = 'application/x-zinarix-video-media';

const KIND_ICON: Record<MediaKind, IconName> = { video: 'play', audio: 'chart', image: 'image' };

export async function pickAndImport(): Promise<void> {
  const paths = await api().video.pickMedia();
  if (paths.length) await importPaths(paths);
}

export function MediaLibrary() {
  const media = useV((s) => s.project.media);
  const thumbs = useV((s) => s.thumbs);
  const importing = useV((s) => s.importing);
  const usage = useV((s) => {
    const n: Record<string, number> = {};
    for (const c of s.project.clips) n[c.mediaId] = (n[c.mediaId] ?? 0) + 1;
    return JSON.stringify(n);
  });
  const used = JSON.parse(usage) as Record<string, number>;
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<MediaKind | 'all'>('all');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [over, setOver] = useState(false);
  const [gen, setGen] = useState(false);
  const [rec, setRec] = useState(false);
  // Minimized or closed: its dialogs close too (a hidden Modal would keep the keyboard).
  const hidden = useV((s) => s.minimized || !s.open);
  useEffect(() => {
    if (!hidden) return;
    setGen(false);
    setRec(false);
  }, [hidden]);
  const recPhase = useRec((r) => r.phase);

  const shown = media.filter(
    (m) =>
      (kind === 'all' || m.kind === kind) && (!q || m.name.toLowerCase().includes(q.toLowerCase())),
  );

  return (
    <div
      className={`vs-library ${over ? 'vs-drop-over' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={(e) => {
        // Only when leaving the panel, not when moving over a card inside it.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const paths = [...e.dataTransfer.files]
          .map((f) => api().app.pathForFile(f))
          .filter(Boolean);
        void importPaths(paths);
      }}
    >
      <div className="vs-lib-head">
        <button
          className="primary vs-import"
          title={tv('importHint')}
          onClick={() => void pickAndImport()}
        >
          <Icon name="plus" size={14} /> {tv('import')}
        </button>
        <button
          className={`vs-import ${gen ? 'on' : ''}`}
          title={tg('openHint')}
          aria-haspopup="dialog"
          onClick={() => setGen(true)}
        >
          <Icon name="sparkle" size={14} /> {tg('open')}
        </button>
        <button
          className="vs-import"
          title={t4('recOpenHint')}
          aria-haspopup="dialog"
          disabled={recPhase !== 'idle'}
          onClick={() => setRec(true)}
        >
          <span className="vs-rec-dot" /> {t4('recOpen')}
        </button>
        <div className="vs-seg" role="group" aria-label={tv('list')}>
          <button
            className={view === 'grid' ? 'on' : ''}
            aria-pressed={view === 'grid'}
            title={tv('grid')}
            aria-label={tv('grid')}
            onClick={() => setView('grid')}
          >
            <Icon name="columns" size={14} />
          </button>
          <button
            className={view === 'list' ? 'on' : ''}
            aria-pressed={view === 'list'}
            title={tv('list')}
            aria-label={tv('list')}
            onClick={() => setView('list')}
          >
            <Icon name="menu" size={14} />
          </button>
        </div>
      </div>
      {gen && <GeneratePanel onClose={() => setGen(false)} />}
      {rec && <RecordDialog onClose={() => setRec(false)} />}
      <input
        className="vs-search"
        placeholder={tv('searchMedia')}
        aria-label={tv('searchMedia')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="vs-chips" role="group" aria-label={tv('mediaFilter')}>
        {(['all', 'video', 'audio', 'image'] as const).map((k) => (
          <Button key={k} size="sm" variant="ghost" pressed={kind === k} onClick={() => setKind(k)}>
            {tv(k)}
          </Button>
        ))}
      </div>
      {importing.map((n) => (
        <div key={n} className="vs-importing">
          <span className="vs-spinner" /> {tv('importing', { name: n })}
        </div>
      ))}
      {!media.length && !importing.length ? (
        <button className="vs-lib-empty" onClick={() => void pickAndImport()}>
          <Icon name="download" size={28} />
          <span>{tv('dropHere')}</span>
        </button>
      ) : media.length && !shown.length ? (
        <p className="vs-lib-none vs-dim">{tv('noResults')}</p>
      ) : (
        <div className={view === 'grid' ? 'vs-grid' : 'vs-list'}>
          {shown.map((m) => (
            <MediaCard key={m.id} m={m} thumb={thumbs[m.id]} used={used[m.id] ?? 0} />
          ))}
        </div>
      )}
    </div>
  );
}

function MediaCard({ m, thumb, used }: { m: MediaItem; thumb?: string; used: number }) {
  const [hoverX, setHoverX] = useState<number | null>(null);
  const proxy = useV((s) => !!s.proxies[m.id]);
  const prog = useV((s) => s.proxyProg[m.id]);
  const proxyable = needsProxy(m);
  // Hovering scrubs through the thumbnail strip (24 frames).
  const frame = hoverX == null ? 4 : Math.min(23, Math.floor(hoverX * 24));
  const strip = m.kind === 'video' && thumb;
  const picked = useV((s) => s.mediaSel === m.id && !s.selection.length);
  const noAlt = !m.alt?.trim();
  // F6.4.1: choosing a file shows it in the Inspector (its alternative text and description).
  const pick = () => setV({ mediaSel: m.id, selection: [] });
  return (
    <div
      className={`vs-card ${m.missing ? 'vs-missing' : ''} ${picked ? 'vs-picked' : ''}`}
      role="group"
      aria-label={mediaLabel(m)}
      aria-describedby={`vs-card-meta-${m.id}${noAlt ? ` vs-card-noalt-${m.id}` : ''}`}
      aria-current={picked ? 'true' : undefined}
      draggable={!m.missing}
      tabIndex={0}
      data-vs-keys=""
      title={m.path}
      onDragStart={(e) => {
        e.dataTransfer.setData(MEDIA_DRAG, m.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={pick}
      onDoubleClick={() => !m.missing && addToTimeline(m)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' && !m.missing) addToTimeline(m);
        if (e.key === ' ') {
          e.preventDefault();
          pick();
        }
        if (e.key === 'Delete') void removeMedia(m);
      }}
    >
      <div
        className="vs-thumb"
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHoverX((e.clientX - r.left) / r.width);
        }}
        onMouseLeave={() => setHoverX(null)}
        style={
          strip
            ? {
                backgroundImage: `url("${thumb}")`,
                backgroundSize: '2400% 100%',
                backgroundPosition: `${(frame / 23) * 100}% 0`,
              }
            : thumb
              ? {
                  backgroundImage: `url("${thumb}")`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : undefined
        }
      >
        {!thumb && <Icon name={KIND_ICON[m.kind]} size={22} />}
        {m.kind !== 'image' && <span className="vs-badge">{fmtDuration(m.duration)}</span>}
        {used > 0 && <span className="vs-used" title={`${used}`} />}
        {proxy && (
          <span className="vs-proxy-tag" title={t4('proxyHint')}>
            {t4('proxyBadge')}
          </span>
        )}
        {prog !== undefined && (
          <span
            className="vs-proxy-prog"
            role="progressbar"
            aria-valuenow={Math.round(prog * 100)}
            aria-label={t4('proxyMaking', { pct: Math.round(prog * 100) })}
            title={t4('proxyMaking', { pct: Math.round(prog * 100) })}
          >
            <span style={{ width: `${Math.round(prog * 100)}%` }} />
          </span>
        )}
      </div>
      <div className="vs-card-body">
        <div className="vs-card-name">{m.name}</div>
        <div className="vs-dim vs-card-meta" id={`vs-card-meta-${m.id}`}>
          {m.missing ? (
            <span className="vs-warn">{tv('missing')}</span>
          ) : (
            <>
              {m.width ? `${m.width}×${m.height}` : tv(m.kind)}
              {m.fps ? ` · ${Math.round(m.fps * 100) / 100} fps` : ''} · {fmtBytes(m.size)}
            </>
          )}
        </div>
        {noAlt && (
          <div className="vs-noalt" id={`vs-card-noalt-${m.id}`} title={tv('noAltHint')}>
            <Icon name="warning" size={11} /> {tv('noAlt')}
          </div>
        )}
      </div>
      <div className="vs-card-actions">
        {m.missing ? (
          <button onClick={() => void relinkMedia(m)}>{tv('relink')}</button>
        ) : (
          <button
            className="vs-icon-btn"
            title={tv('addToTimeline')}
            aria-label={tv('addToTimeline')}
            onClick={() => addToTimeline(m)}
          >
            <Icon name="plus" size={14} />
          </button>
        )}
        {!m.missing && (m.kind === 'image' || m.hasVideo) && (
          <button
            className="vs-icon-btn"
            title={tv('overlay')}
            aria-label={tv('overlay')}
            onClick={() => overlayToTimeline(m)}
          >
            <Icon name="layers" size={14} />
          </button>
        )}
        {proxyable && !proxy && (
          <button
            className="vs-icon-btn"
            title={
              prog !== undefined ? t4('proxyCancel') : `${t4('proxyMake')} · ${t4('proxyHint')}`
            }
            aria-label={prog !== undefined ? t4('proxyCancel') : t4('proxyMake')}
            onClick={() => (prog !== undefined ? cancelProxy(m) : void makeProxy(m))}
          >
            <Icon name={prog !== undefined ? 'stop' : 'bolt'} size={14} />
          </button>
        )}
        <button
          className="vs-icon-btn"
          title={tv('removeMedia')}
          aria-label={tv('removeMedia')}
          onClick={() => void removeMedia(m)}
        >
          <Icon name="trash" size={14} />
        </button>
      </div>
    </div>
  );
}
