/**
 * Fase 2.1c: the project graph, a tab of the editor area ("Grafo del proyecto" in the palette).
 * Draws the project map (2.1a, `knowledge.projectMap`) as modules and arrows from importer to
 * imported; clicking a module shows its files (with the modules around it) and clicking a
 * file opens it. The side panel shows the selected module: AI summary, entry points, files,
 * what it uses and what uses it, and its page of the project wiki (2.1b) when there is one.
 * Layout and graph building are pure (shared/projectGraph.ts).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, WheelEvent } from 'react';
import type { MapModule, ProjectMap } from '../../shared/projectMap';
import {
  edgePath,
  fileGraph,
  layoutGraph,
  moduleGraph,
  neighborhood,
  wikiDescription,
  type PlacedNode,
} from '../../shared/projectGraph';
import { wikiPageNames } from '../../shared/wiki';
import { errText } from '../errText';
import { api, openFile, toast, useStore } from '../store';
import { Badge, Button, EmptyState, IconButton, Spinner, Switch } from '../ui';
import { Icon } from './Icon';
import { tpg } from './graph/projectGraphStrings';
import './graph/project-graph.css';

const NODE_W = 184;
const NODE_H = 34;
const SIDE_FILES = 40;

interface View {
  k: number;
  x: number;
  y: number;
}

const kindLabel = (m: MapModule) =>
  tpg(m.kind === 'test' ? 'kind_test' : m.kind === 'script' ? 'kind_script' : 'kind_code');

export function ProjectGraph() {
  const root = useStore((s) => s.workspace?.root ?? null);
  const [map, setMap] = useState<ProjectMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [wiki, setWiki] = useState(false);
  const [tests, setTests] = useState(false);
  /** The module whose files are drawn (null: the modules). */
  const [focus, setFocus] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<View>({ k: 1, x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(
    null,
  );

  const load = useCallback(
    (force = false) => {
      if (!root) return;
      setLoading(true);
      setError(null);
      void api()
        .knowledge.projectMap(force ? { force: true } : undefined)
        .then((m) => setMap(m))
        .catch((e: unknown) => setError(errText(e)))
        .finally(() => setLoading(false));
      void api()
        .knowledge.wikiStatus()
        .then((s) => setWiki(!!s?.exists))
        .catch(() => setWiki(false));
    },
    [root],
  );
  useEffect(() => {
    setMap(null);
    setFocus(null);
    setSelected(null);
    load();
  }, [load]);
  // The wiki rebuilt the map (2.1b): read it again, quietly.
  useEffect(
    () =>
      api().on((ev) => {
        if (ev.type === 'knowledge:wiki') load();
      }),
    [load],
  );

  const rootLabel = tpg('root');
  const byId = useMemo(() => new Map((map?.modules ?? []).map((m) => [m.id, m])), [map]);
  const graph = useMemo(() => {
    if (!map) return null;
    return focus && byId.has(focus)
      ? fileGraph(map, focus, { rootLabel })
      : moduleGraph(map, { tests, rootLabel });
  }, [map, focus, tests, byId, rootLabel]);
  const layout = useMemo(
    () =>
      graph
        ? layoutGraph(graph, {
            colWidth: NODE_W + 70,
            rowHeight: NODE_H + 18,
            pad: NODE_W / 2 + 24,
          })
        : null,
    [graph],
  );
  const placed = useMemo(() => new Map((layout?.nodes ?? []).map((n) => [n.id, n])), [layout]);

  /** Fits the whole graph in the box. */
  const fit = useCallback(() => {
    const el = box.current;
    if (!el || !layout) return;
    const w = el.clientWidth || 800;
    const h = el.clientHeight || 600;
    // Never smaller than readable: a big graph starts at the top left and is dragged around.
    const k = Math.max(0.7, Math.min(1.25, w / layout.width, h / layout.height));
    const place = (room: number, size: number) => (size * k <= room ? (room - size * k) / 2 : 0);
    setView({ k, x: place(w, layout.width), y: place(h, layout.height) });
  }, [layout]);
  useEffect(() => fit(), [fit]);

  const zoom = (factor: number, cx?: number, cy?: number) =>
    setView((v) => {
      const el = box.current;
      const px = cx ?? (el?.clientWidth ?? 0) / 2;
      const py = cy ?? (el?.clientHeight ?? 0) / 2;
      const k = Math.max(0.2, Math.min(3, v.k * factor));
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('.pg-node')) return;
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    // a click on the empty canvas (no drag) clears the selection in the modules view
    if (d && !d.moved && !focus) setSelected(null);
  };

  const enterModule = (id: string) => {
    setFocus(id);
    setSelected(id);
    setQuery('');
  };
  const open = (path: string) => void openFile(path).catch((e: unknown) => toast(errText(e)));
  const activate = (n: PlacedNode) => {
    if (n.kind === 'file') open(n.id);
    else if (n.kind === 'neighbor') enterModule(n.id.slice(4));
    else if (selected === n.id) enterModule(n.id);
    else setSelected(n.id);
  };
  const onNodeKey = (e: KeyboardEvent<SVGGElement>, n: PlacedNode) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate(n);
    }
  };

  const q = query.trim().toLowerCase();
  const matches = (n: PlacedNode) =>
    !q || n.id.toLowerCase().includes(q) || n.label.toLowerCase().includes(q);
  const lit = useMemo(() => {
    const id = focus ? null : selected;
    return id && layout ? neighborhood(layout.edges, id) : null;
  }, [layout, selected, focus]);
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !layout) return;
    const hit = layout.nodes.find(matches);
    if (!hit) return;
    activate(hit);
    // bring it into view (a big graph does not fit)
    const el = box.current;
    if (el)
      setView((v) => ({
        ...v,
        x: el.clientWidth / 2 - hit.x * v.k,
        y: el.clientHeight / 2 - hit.y * v.k,
      }));
  };

  const side = (focus ? byId.get(focus) : selected ? byId.get(selected) : undefined) ?? null;
  const pages = useMemo(() => wikiPageNames((map?.modules ?? []).map((m) => m.id)), [map]);

  if (!root)
    return (
      <div className="project-graph">
        <EmptyState icon={<Icon name="compass" size={20} />} title={tpg('noFolder')} />
      </div>
    );
  if (error && !map)
    return (
      <div className="project-graph">
        <EmptyState
          icon={<Icon name="warning" size={20} />}
          title={tpg('loadFailed', { error })}
          action={<Button onClick={() => load()}>{tpg('retry')}</Button>}
        />
      </div>
    );
  if (!map || !layout || !graph)
    return (
      <div className="project-graph pg-loading" aria-busy="true">
        <Spinner />
        <span>{tpg('loading')}</span>
      </div>
    );
  if (!map.modules.length)
    return (
      <div className="project-graph">
        <EmptyState
          icon={<Icon name="compass" size={20} />}
          title={tpg('emptyTitle')}
          hint={tpg('emptyHint')}
        />
      </div>
    );

  const name = (id: string) => (id === '.' ? rootLabel : id);
  // many arrows (a big project): fainter until a module is picked
  const svgClass = layout.edges.length > 80 ? 'pg-svg is-dense' : 'pg-svg';
  const nodeName = (n: PlacedNode) =>
    n.kind === 'file'
      ? tpg('nodeFile', { label: n.id })
      : n.kind === 'neighbor'
        ? tpg('nodeNeighbor', { label: name(n.id.slice(4)) })
        : tpg('nodeModule', { label: name(n.id), n: n.size });

  return (
    <div className="project-graph">
      <header className="pg-head">
        <div className="pg-title">
          <h1>
            <Icon name="compass" size={16} />
            {tpg('title')}
          </h1>
          <p>{tpg('intro')}</p>
        </div>
        <div className="pg-tools">
          <input
            className="pg-search"
            type="search"
            value={query}
            placeholder={tpg('search')}
            aria-label={tpg('search')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
          />
          {!focus && <Switch label={tpg('tests')} checked={tests} onCheckedChange={setTests} />}
          <IconButton
            label={tpg('zoomOut')}
            icon={<span aria-hidden="true">−</span>}
            onClick={() => zoom(1 / 1.25)}
          />
          <IconButton
            label={tpg('zoomIn')}
            icon={<Icon name="zoomIn" size={14} />}
            onClick={() => zoom(1.25)}
          />
          <IconButton label={tpg('fit')} icon={<Icon name="maximize" size={14} />} onClick={fit} />
          <IconButton
            label={tpg('refresh')}
            icon={<Icon name="refresh" size={14} />}
            loading={loading}
            onClick={() => load(true)}
          />
        </div>
      </header>
      <div className="pg-crumbs">
        {focus ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setFocus(null)}>
              <Icon name="back" size={12} /> {tpg('modules')}
            </Button>
            <span aria-hidden="true">›</span>
            <strong>{name(focus)}</strong>
          </>
        ) : (
          <span>
            {tpg('summary', {
              files: map.files,
              modules: map.modules.length,
              edges: map.moduleEdges.length,
            })}
          </span>
        )}
        {graph.hidden > 0 && <Badge tone="neutral">{tpg('hidden', { n: graph.hidden })}</Badge>}
      </div>
      <div className="pg-body">
        <div
          ref={box}
          className="pg-canvas"
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          <svg className={svgClass} role="group" aria-label={tpg('graphLabel')}>
            <defs>
              <marker
                id="pg-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerUnits="userSpaceOnUse"
                markerWidth="9"
                markerHeight="9"
                orient="auto-start-reverse"
              >
                <path d="M0,0 L10,5 L0,10 z" className="pg-arrowhead" />
              </marker>
            </defs>
            <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
              {layout.edges.map((e) => {
                const a = placed.get(e.from);
                const b = placed.get(e.to);
                if (!a || !b) return null;
                const on = !!lit && (e.from === selected || e.to === selected);
                return (
                  <path
                    key={`${e.from}\n${e.to}`}
                    className={`pg-edge${on ? ' is-lit' : ''}${lit && !on ? ' is-dim' : ''}`}
                    d={edgePath(a, b, NODE_W / 2)}
                    strokeWidth={Math.min(4, 1 + Math.log2(e.count))}
                    markerEnd="url(#pg-arrow)"
                  >
                    <title>{`${name(e.from.replace(/^mod:/, ''))} → ${name(e.to.replace(/^mod:/, ''))} (${e.count})`}</title>
                  </path>
                );
              })}
              {layout.nodes.map((n) => {
                const dim = (lit && !lit.has(n.id)) || (q && !matches(n));
                return (
                  <g
                    key={n.id}
                    className={`pg-node pg-${n.kind}${n.id === selected || n.id === `mod:${selected}` ? ' is-selected' : ''}${dim ? ' is-dim' : ''}${n.entry ? ' is-entry' : ''}`}
                    data-id={n.id}
                    transform={`translate(${n.x - NODE_W / 2},${n.y - NODE_H / 2})`}
                    role="button"
                    tabIndex={0}
                    aria-label={nodeName(n)}
                    aria-pressed={n.kind === 'file' ? undefined : n.id === selected}
                    onClick={() => activate(n)}
                    onDoubleClick={() =>
                      n.kind !== 'file' && n.kind !== 'neighbor' && enterModule(n.id)
                    }
                    onKeyDown={(e) => onNodeKey(e, n)}
                  >
                    <title>{n.kind === 'neighbor' ? name(n.id.slice(4)) : name(n.id)}</title>
                    <rect width={NODE_W} height={NODE_H} rx={7} />
                    {n.entry && <circle className="pg-entry-dot" cx={12} cy={NODE_H / 2} r={4} />}
                    <text x={n.entry ? 22 : 12} y={NODE_H / 2} dominantBaseline="central">
                      {n.label.length > 24 ? `${n.label.slice(0, 23)}…` : n.label}
                    </text>
                    {n.kind !== 'file' && (
                      <text
                        className="pg-count"
                        x={NODE_W - 10}
                        y={NODE_H / 2}
                        dominantBaseline="central"
                        textAnchor="end"
                      >
                        {n.size}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
        <aside className="pg-side" aria-label={side ? name(side.id) : tpg('title')}>
          {side ? (
            <ModuleDetail
              m={side}
              name={name}
              inFiles={focus === side.id}
              wikiPage={wiki ? pages.get(side.id) : undefined}
              onOpen={open}
              onSelect={(id) => (focus ? enterModule(id) : setSelected(id))}
              onFiles={() => (focus === side.id ? setFocus(null) : enterModule(side.id))}
            />
          ) : (
            <p className="pg-hint">{tpg('pickHint')}</p>
          )}
        </aside>
      </div>
    </div>
  );
}

function ModuleDetail({
  m,
  name,
  inFiles,
  wikiPage,
  onOpen,
  onSelect,
  onFiles,
}: {
  m: MapModule;
  name: (id: string) => string;
  inFiles: boolean;
  wikiPage: string | undefined;
  onOpen: (path: string) => void;
  onSelect: (id: string) => void;
  onFiles: () => void;
}) {
  const rel = (p: string) => (m.id === '.' ? p : p.slice(m.id.length + 1));
  // The map's summary, else the AI description on the module's wiki page (2.1b).
  const [fromWiki, setFromWiki] = useState('');
  useEffect(() => {
    setFromWiki('');
    if (m.summary || !wikiPage) return;
    let on = true;
    void api()
      .workspace.readFile(`.zinarix/wiki/${wikiPage}`)
      .then((f) => on && setFromWiki(wikiDescription(f.content)))
      .catch(() => undefined);
    return () => {
      on = false;
    };
  }, [m.id, m.summary, wikiPage]);
  const about = m.summary ?? fromWiki;
  return (
    <div className="pg-detail">
      <h2 title={m.id}>{name(m.id)}</h2>
      <div className="pg-badges">
        <Badge tone={m.kind === 'code' ? 'accent' : 'neutral'}>{kindLabel(m)}</Badge>
        <Badge tone="neutral">{tpg('filesN', { n: m.files.length })}</Badge>
        {m.langs.slice(0, 3).map((l) => (
          <Badge key={l} tone="neutral">
            {l}
          </Badge>
        ))}
      </div>
      <p className={about ? 'pg-summary' : 'pg-summary is-empty'}>{about || tpg('noSummary')}</p>
      <div className="pg-actions">
        <Button size="sm" onClick={onFiles}>
          {inFiles ? tpg('backToModules') : tpg('openFiles')}
        </Button>
        {wikiPage && (
          <Button
            size="sm"
            variant="ghost"
            start={<Icon name="books" size={12} />}
            onClick={() => onOpen(`.zinarix/wiki/${wikiPage}`)}
          >
            {tpg('wikiPage')}
          </Button>
        )}
      </div>
      {m.entries.length > 0 && (
        <section>
          <h3>{tpg('entries')}</h3>
          <ul className="pg-list">
            {m.entries.map((p) => (
              <li key={p}>
                <button type="button" className="pg-link" onClick={() => onOpen(p)}>
                  {rel(p)}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3>{tpg('files')}</h3>
        <ul className="pg-list">
          {m.files.slice(0, SIDE_FILES).map((p) => (
            <li key={p}>
              <button type="button" className="pg-link" title={p} onClick={() => onOpen(p)}>
                {rel(p)}
              </button>
            </li>
          ))}
          {m.files.length > SIDE_FILES && (
            <li className="pg-more">{tpg('more', { n: m.files.length - SIDE_FILES })}</li>
          )}
        </ul>
      </section>
      {(
        [
          ['uses', m.uses],
          ['usedBy', m.usedBy],
        ] as const
      ).map(([key, links]) =>
        links.length ? (
          <section key={key}>
            <h3>{tpg(key)}</h3>
            <ul className="pg-list">
              {links.slice(0, 12).map((l) => (
                <li key={l.id}>
                  <button type="button" className="pg-link" onClick={() => onSelect(l.id)}>
                    {name(l.id)}
                  </button>
                  <span className="pg-dim"> ({l.count})</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null,
      )}
      {m.packages.length > 0 && (
        <section>
          <h3>{tpg('packages')}</h3>
          <p className="pg-dim">{m.packages.slice(0, 12).join(', ')}</p>
        </section>
      )}
    </div>
  );
}
