import { useEffect, useRef, useState } from 'react';
import { openLink } from '../../links';
import { api, openFile, toast } from '../../store';
import { askAgent } from '../Chat';
import { Button, Checkbox, Select } from '../../ui';
import { Icon } from '../Icon';
import {
  ENGINE_TARGETS_OF,
  matchEngine,
  type EngineBuildResult,
  type EngineStatus,
  type EngineTarget,
} from '../../../shared/engineBuild';
import type { OtherEngineProject } from '../../../shared/games';
import { tgm } from './gamesStrings';

/**
 * One Unity / Unreal project of the Games panel (0C.5): open it in its editor, check the
 * code (Unity -batchmode / UnrealBuildTool) and build a playable game (BuildPipeline /
 * AutomationTool BuildCookRun) with the engine's command line, the log live and the errors
 * that open the file at the line.
 */

const MAX_OUT = 400_000;

interface BuildState {
  out: string;
  running: 'check' | 'build' | null;
  result: EngineBuildResult | null;
  error: string | null;
}

/** Builds outlive the panel (it can be closed and opened again while Unity works). */
const states = new Map<string, BuildState>();
const listeners = new Map<string, Set<() => void>>();
let sub: (() => void) | null = null;

function patch(key: string, p: Partial<BuildState>): void {
  const cur = states.get(key) ?? { out: '', running: null, result: null, error: null };
  states.set(key, { ...cur, ...p });
  for (const f of listeners.get(key) ?? []) f();
}

function listen(): void {
  sub ??= api().on((ev) => {
    if (ev.type !== 'games' || ev.event.kind !== 'run-data' || !states.has(ev.event.key)) return;
    const cur = states.get(ev.event.key)!;
    const next = cur.out + ev.event.chunk;
    patch(ev.event.key, { out: next.length > MAX_OUT ? next.slice(next.length - MAX_OUT) : next });
  });
}

function useBuild(key: string): BuildState {
  const [, bump] = useState(0);
  useEffect(() => {
    listen();
    const f = () => bump((n) => n + 1);
    let set = listeners.get(key);
    if (!set) listeners.set(key, (set = new Set()));
    set.add(f);
    return () => void set.delete(f);
  }, [key]);
  return states.get(key) ?? { out: '', running: null, result: null, error: null };
}

const errText = (e: unknown) =>
  String((e as Error)?.message ?? e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

function hostTarget(): EngineTarget {
  const p = navigator.platform.toLowerCase();
  return p.includes('win') ? 'windows' : p.includes('mac') ? 'mac' : 'linux';
}

export function EngineBox({
  project,
  status,
  onStatus,
}: {
  project: OtherEngineProject;
  status: EngineStatus | null;
  onStatus: (s: EngineStatus) => void;
}) {
  const app = project.kind === 'unity' ? 'Unity' : 'Unreal';
  const key = `engine:${project.kind}:${project.dir}`;
  const st = useBuild(key);
  const targets = ENGINE_TARGETS_OF[project.kind];
  const [target, setTarget] = useState<EngineTarget>(() =>
    targets.includes(hostTarget()) ? hostTarget() : targets[0]!,
  );
  const [dev, setDev] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const pre = useRef<HTMLPreElement>(null);
  const match = status ? matchEngine(status[project.kind], project.version) : null;

  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [st.out, showLog]);

  const run = async (action: 'check' | 'build') => {
    patch(key, { out: '', running: action, result: null, error: null });
    setShowLog(true);
    try {
      const r = await api().games.engineBuild(key, project.kind, project.dir, {
        action,
        ...(action === 'build' ? { target, development: dev } : {}),
      });
      patch(key, { running: null, result: r });
      if (r.ok && r.outPath) toast(tgm('engBuilt', { path: r.outPath, s: r.seconds }));
    } catch (e) {
      patch(key, { running: null, error: errText(e) });
    }
  };
  const stop = () => void api().games.engineStop(key);
  const pick = async () => {
    try {
      const s = await api().games.pickEngine(project.kind);
      if (s) onStatus(s);
    } catch (e) {
      toast(tgm('error', { err: errText(e) }));
    }
  };

  const r = st.result;
  const problems = r?.problems ?? [];
  const errors = problems.filter((p) => p.severity === 'error');
  const rel = (f: string) =>
    f && !/^([A-Za-z]:)?[\\/]/.test(f) ? (project.dir ? `${project.dir}/${f}` : f) : null;
  const fix = () =>
    askAgent(
      tgm('engFixPrompt', {
        app,
        dir: project.dir || '.',
        errors: errors
          .slice(0, 40)
          .map(
            (p) =>
              `${p.file ? `${rel(p.file) ?? p.file}${p.line ? `:${p.line}` : ''}: ` : ''}${p.code ? `${p.code} ` : ''}${p.message}`,
          )
          .join('\n'),
      }),
    );

  return (
    <div className="gm-engine" data-engine={project.kind}>
      <div className="gm-row">
        <span className={`gm-tag ${project.kind}`}>{app}</span>
        <span className="gm-name" title={project.dir || '.'}>
          {project.name}
        </span>
        <div className="spacer" />
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            void api()
              .games.openOther(project.kind, project.dir, project.file)
              .then(() => toast(tgm('opened', { app })))
              .catch((e) => toast(tgm('error', { err: errText(e) })))
          }
        >
          {tgm('openIn', { app })}
        </Button>
      </div>

      <div className="gm-dim gm-engine-found">
        {project.version && <span>{tgm('version', { v: project.version })}</span>}
        {match && (
          <>
            <span aria-hidden="true">·</span>
            <span
              className="gm-engine-ver"
              title={`${app} ${match.install.version}: ${match.install.path}`}
            >
              {match.exact
                ? tgm('engFound', { app })
                : tgm('engFoundOther', { app, v: match.install.version })}
            </span>
            <Button
              variant="ghost"
              size="sm"
              title={tgm('engPickHint', { app })}
              onClick={() => void pick()}
            >
              {tgm('engPick')}
            </Button>
          </>
        )}
      </div>
      {status && !match && (
        <div className="gm-card gm-engine-missing">
          <p>
            {tgm('engMissing', { app })}{' '}
            {project.kind === 'unity' ? tgm('engMissingUnity') : tgm('engMissingUnreal')}
          </p>
          <div className="gm-btns">
            <Button
              size="sm"
              onClick={() =>
                openLink(
                  project.kind === 'unity'
                    ? 'https://unity.com/download'
                    : 'https://www.unrealengine.com/download',
                )
              }
            >
              {project.kind === 'unity' ? tgm('engDownloadUnity') : tgm('engDownloadUnreal')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void pick()}>
              {tgm('engPick')}
            </Button>
          </div>
        </div>
      )}

      <div className="gm-btns">
        {st.running ? (
          <Button variant="danger" start={<Icon name="stop" size={13} />} onClick={stop}>
            {st.running === 'check' ? tgm('engChecking') : tgm('engBuilding')} · {tgm('engStop')}
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              disabled={!match}
              title={tgm('engCheckHint')}
              start={<Icon name="check" size={13} />}
              onClick={() => void run('check')}
            >
              {tgm('engCheck')}
            </Button>
            <Button
              variant="primary"
              disabled={!match}
              title={tgm('engBuildHint')}
              start={<Icon name="play" size={13} />}
              onClick={() => void run('build')}
            >
              {tgm('engBuild')}
            </Button>
          </>
        )}
      </div>
      <div className="gm-row gm-engine-opts">
        <Select
          className="gm-grow"
          value={target}
          disabled={!!st.running}
          aria-label={tgm('engTarget')}
          onChange={(e) => setTarget(e.target.value as EngineTarget)}
          options={targets.map((t) => ({ value: t, label: tgm(`t_${t}`) }))}
        />
        <Checkbox
          className="gm-check"
          label={tgm('engDev')}
          title={tgm('engDevHint')}
          checked={dev}
          disabled={!!st.running}
          onChange={(e) => setDev(e.target.checked)}
        />
      </div>

      {(st.error || r) && (
        <div
          className={`gm-status gm-check-msg ${r?.ok ? 'ok' : 'bad'}`}
          role={r?.ok ? 'status' : 'alert'}
        >
          <Icon name={r?.ok ? 'check' : 'warning'} size={12} />
          <span>
            {st.error
              ? tgm('error', { err: st.error })
              : r!.stopped
                ? tgm('engStopped')
                : r!.ok
                  ? r!.outPath
                    ? tgm('engBuilt', { path: r!.outPath, s: r!.seconds })
                    : tgm('engOk', { s: r!.seconds })
                  : tgm('engFailed', { n: errors.length, code: r!.exitCode ?? '?' })}
          </span>
          {r?.ok && r.outPath && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void api().workspace.reveal(r.outPath!)}
            >
              {tgm('engOpenOut')}
            </Button>
          )}
        </div>
      )}
      {r?.note && <div className="gm-dim gm-engine-note">{r.note}</div>}
      {r && r.hints.length > 0 && (
        <div className="gm-engine-hints">
          <div className="gm-dim">{tgm('engHints')}</div>
          <ul>
            {r.hints.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </div>
      )}
      {problems.length > 0 && (
        <div className="gm-problems">
          <div className="gm-row">
            <span className="gm-dim">{tgm('problems', { n: problems.length })}</span>
            <div className="spacer" />
            {errors.length > 0 && (
              <Button size="sm" start={<Icon name="message" size={13} />} onClick={fix}>
                {tgm('fix')}
              </Button>
            )}
          </div>
          {problems.slice(0, 100).map((p, i) => {
            const path = rel(p.file);
            return (
              <Button
                key={i}
                variant="ghost"
                size="sm"
                className={`gm-problem ${p.severity}`}
                disabled={!path}
                title={p.file ? `${p.file}${p.line ? `:${p.line}` : ''}` : undefined}
                onClick={() =>
                  path &&
                  void openFile(path, p.line ? { line: p.line, column: p.col ?? 1 } : undefined)
                }
              >
                <Icon name={p.severity === 'error' ? 'x' : 'warning'} size={12} />
                <span className="gm-pmsg">
                  {p.code && <span className="gm-dim">{p.code} </span>}
                  {p.message}
                  {p.count > 1 && <span className="gm-dim"> ×{p.count}</span>}
                </span>
                {p.file && (
                  <span className="gm-ploc">
                    {p.file.split('/').pop()}
                    {p.line ? `:${p.line}` : ''}
                  </span>
                )}
              </Button>
            );
          })}
        </div>
      )}
      {(st.out || st.running) && (
        <>
          <Button
            variant="ghost"
            size="sm"
            className="gm-toggle"
            aria-expanded={showLog}
            start={<Icon name={showLog ? 'chevronDown' : 'chevron'} size={12} />}
            onClick={() => setShowLog((v) => !v)}
          >
            {tgm('output')}
          </Button>
          {showLog && (
            <pre className="gm-out" ref={pre}>
              {st.out || <span className="gm-dim">{tgm('noOutput')}</span>}
            </pre>
          )}
        </>
      )}
    </div>
  );
}
