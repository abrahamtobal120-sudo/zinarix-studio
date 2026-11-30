import { useRovingGroup } from '../../a11y';
import { useState } from 'react';
import type { VideoJobView } from '../../../shared/api';
import type { ExportOptions } from '../../../shared/video';
import {
  EXPORT_PRESETS,
  LOUDNESS_TARGETS,
  RESOLUTIONS,
  FPS_CHOICES,
  defaultExport,
  estimateSize,
  projectDuration,
  sizeFor,
} from '../../../shared/video';
import type { CaptionMode } from '../../../shared/videoCaptions';
import { CAPTION_MODES, exportGaps, initialCaptionMode } from '../../../shared/videoCaptions';
import { api, toast, useStore } from '../../store';
import { Button, Checkbox, IconButton, Modal, ProgressBar, Spinner } from '../../ui';
import { Icon } from '../Icon';
import { type ProKey, tp } from './proStrings';
import { type VideoKey, fmtBytes, fmtDuration, presetLabel, tv } from './strings';
import { textPngs } from './textDraw';
import { getV, setV, useV } from './videoStore';

export function ExportDialog() {
  const presetKeys = useRovingGroup('radio');
  const project = useV((s) => s.project);
  const total = projectDuration(project);
  const hasRange = project.inPoint != null || project.outPoint != null;
  const [presetId, setPresetId] = useState(EXPORT_PRESETS[0]!.id);
  const [opts, setOpts] = useState<ExportOptions>(() => defaultExport(project));
  const [range, setRange] = useState<'all' | 'io'>(hasRange ? 'io' : 'all');
  const [busy, setBusy] = useState(false);
  // Fase 12: kept across preset changes (a preset is about the picture).
  const [loudness, setLoudness] = useState<number | null>(null);
  // F6.4.2: captions as picture, stream, files or nothing; descriptions next to the video.
  const captionsDefault = useStore((s) => s.prefs.captionsDefault);
  const [captions, setCaptions] = useState<CaptionMode>(() => initialCaptionMode(captionsDefault));
  const [descriptions, setDescriptions] = useState(() =>
    project.media.some((m) => !!m.description?.trim()),
  );

  const final: ExportOptions = {
    ...opts,
    loudness,
    captions,
    descriptions,
    start: range === 'io' ? (project.inPoint ?? 0) : 0,
    end: range === 'io' ? (project.outPoint ?? total) : total,
  };
  const short = Math.min(opts.width, opts.height);

  const pickPreset = (id: string) => {
    setPresetId(id);
    const pr = EXPORT_PRESETS.find((x) => x.id === id)!;
    setOpts(defaultExport(project, pr));
  };
  const setShort = (s: number) => setOpts((o) => ({ ...o, ...sizeFor(o.width, o.height, s) }));

  const start = async () => {
    if (!(final.end > final.start)) return toast(tv('exportEmpty'));
    setBusy(true);
    try {
      const out = await api().video.exportPath(project.name);
      if (!out) return;
      const pr = getV().project;
      await api().video.export(pr, final, out, textPngs(pr.clips, final.width, final.height));
      // The user asked for it: the queue shows how it goes (an export of the AI does not open it).
      setV({ dialog: 'queue' });
    } catch (e) {
      toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setBusy(false);
    }
  };

  const close = () => setV({ dialog: null });
  return (
    <Modal
      layer="studio"
      title={tv('exportTitle')}
      onClose={close}
      footer={
        <>
          <span className="vs-dim vs-export-estimate">
            {tv('estimate', {
              size: `~${fmtBytes(estimateSize(final))}`,
              dur: fmtDuration(final.end - final.start),
            })}
          </span>
          <Button onClick={close}>{tv('cancel')}</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!(final.end > final.start)}
            onClick={() => void start()}
          >
            {busy ? tv('preparing') : tv('startExport')}
          </Button>
        </>
      }
    >
      <div className="vs-modal-body">
        <div className="vs-presets" role="radiogroup" {...presetKeys} aria-label={tv('preset')}>
          {EXPORT_PRESETS.map((pr) => (
            <button
              key={pr.id}
              role="radio"
              aria-checked={presetId === pr.id}
              className={presetId === pr.id ? 'on' : ''}
              onClick={() => pickPreset(pr.id)}
            >
              {presetLabel(pr)}
            </button>
          ))}
        </div>
        <div className="vs-form">
          <label>
            <span>{tv('container')}</span>
            <select className="vs-select" value="mp4" disabled>
              <option value="mp4">MP4 · H.264 + AAC</option>
            </select>
          </label>
          <label>
            <span>
              {tv('resolution')} ·{' '}
              <span className="vs-dim">
                {opts.width}×{opts.height}
              </span>
            </span>
            <select
              className="vs-select"
              value={short}
              onChange={(e) => setShort(Number(e.target.value))}
            >
              {RESOLUTIONS.map((r) => (
                <option key={r.id} value={r.short}>
                  {r.id}
                </option>
              ))}
              {!RESOLUTIONS.some((r) => r.short === short) && (
                <option value={short}>{short}p</option>
              )}
            </select>
          </label>
          <label>
            <span>{tv('fps')}</span>
            <select
              className="vs-select"
              value={opts.fps}
              onChange={(e) => setOpts({ ...opts, fps: Number(e.target.value) })}
            >
              {[...new Set([...FPS_CHOICES, opts.fps])]
                .sort((x, y) => x - y)
                .map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
            </select>
          </label>
          <label title={tv('qualityHint')}>
            <span>
              {tv('quality2')} · {opts.crf}
            </span>
            <input
              type="range"
              min={14}
              max={32}
              value={opts.crf}
              onChange={(e) => setOpts({ ...opts, crf: Number(e.target.value) })}
            />
          </label>
          <label>
            <span>{tv('speed')}</span>
            <select
              className="vs-select"
              value={opts.preset}
              onChange={(e) =>
                setOpts({ ...opts, preset: e.target.value as ExportOptions['preset'] })
              }
            >
              <option value="veryfast">{tv('speedVeryfast')}</option>
              <option value="fast">{tv('speedFast')}</option>
              <option value="medium">{tv('speedMedium')}</option>
              <option value="slow">{tv('speedSlow')}</option>
            </select>
          </label>
          <label>
            <span>{tv('audioBitrate')}</span>
            <select
              className="vs-select"
              value={opts.audioKbps}
              onChange={(e) => setOpts({ ...opts, audioKbps: Number(e.target.value) })}
            >
              {[96, 128, 192, 256, 320].map((k) => (
                <option key={k} value={k}>
                  AAC {k} kbps
                </option>
              ))}
            </select>
          </label>
          <label title={tp('loudHint')}>
            <span>{tp('loudness')}</span>
            <select
              className="vs-select"
              value={loudness ?? ''}
              onChange={(e) => setLoudness(e.target.value === '' ? null : Number(e.target.value))}
            >
              <option value="">{tp('loudOff')}</option>
              {LOUDNESS_TARGETS.map((l) => (
                <option key={l} value={l}>
                  {tp(`loud_${-l}` as ProKey)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{tv('range')}</span>
            <select
              className="vs-select"
              value={range}
              onChange={(e) => setRange(e.target.value as 'all' | 'io')}
            >
              <option value="all">{tv('rangeAll')}</option>
              <option value="io" disabled={!hasRange}>
                {tv('rangeInOut')}
              </option>
            </select>
          </label>
        </div>
        <ExportA11y
          start={final.start}
          end={final.end}
          captions={captions}
          setCaptions={setCaptions}
          descriptions={descriptions}
          setDescriptions={setDescriptions}
        />
      </div>
    </Modal>
  );
}

const MODE_KEY: Record<CaptionMode, VideoKey> = {
  burn: 'capBurn',
  track: 'capTrack',
  file: 'capFile',
  none: 'capNoneOpt',
};

/**
 * F6.4.2: the "Accesibilidad" part of the Export dialog. The warnings never block the export;
 * their buttons close the dialog and take the user to the fix (focus included).
 */
function ExportA11y(props: {
  start: number;
  end: number;
  captions: CaptionMode;
  setCaptions: (m: CaptionMode) => void;
  descriptions: boolean;
  setDescriptions: (on: boolean) => void;
}) {
  const project = useV((s) => s.project);
  const gaps = exportGaps(project, props.start, props.end);
  const focusLater = (sel: string) =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => document.querySelector<HTMLElement>(sel)?.focus()),
    );
  const fixVoice = () => {
    const m = gaps.untranscribed[0]!;
    const clip = [...getV().project.clips]
      .sort((a, b) => a.start - b.start)
      .find((c) => c.mediaId === m.id);
    setV({ dialog: null, tab: 'ai', mediaSel: null, selection: clip ? [clip.id] : [] });
    focusLater('#vs-tab-ai');
  };
  const fixAlt = () => {
    setV({ dialog: null, tab: 'media', selection: [], mediaSel: gaps.noAlt[0]!.id });
    focusLater('#vs-alt');
  };
  return (
    <section className="vs-export-a11y" aria-labelledby="vs-export-a11y-h">
      <h3 id="vs-export-a11y-h" className="vs-export-h">
        {tv('expA11y')}
      </h3>
      <div className="vs-form">
        <label>
          <span>{tv('expCaptions')}</span>
          <select
            className="vs-select"
            value={props.captions}
            aria-describedby="vs-cap-mode-hint"
            onChange={(e) => props.setCaptions(e.target.value as CaptionMode)}
          >
            {CAPTION_MODES.map((m) => (
              <option key={m} value={m}>
                {tv(MODE_KEY[m])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p id="vs-cap-mode-hint" className="vs-dim vs-note">
        {tv('capModeHint')}
      </p>
      <Checkbox
        label={tv('expDescriptions')}
        checked={props.descriptions}
        aria-describedby="vs-desc-exp-hint"
        onCheckedChange={props.setDescriptions}
      />
      <p id="vs-desc-exp-hint" className="vs-dim vs-note">
        {tv('expDescHint')}
      </p>
      {gaps.untranscribed.length > 0 && (
        <div className="vs-export-gap">
          <Icon name="warning" size={14} />
          <span>{tv('gapVoice', { n: gaps.untranscribed.length })}</span>
          <Button size="sm" onClick={fixVoice}>
            {tv('gapFixVoice')}
          </Button>
        </div>
      )}
      {gaps.noAlt.length > 0 && (
        <div className="vs-export-gap">
          <Icon name="warning" size={14} />
          <span>{tv('gapAlt', { n: gaps.noAlt.length })}</span>
          <Button size="sm" onClick={fixAlt}>
            {tv('gapFixAlt')}
          </Button>
        </div>
      )}
    </section>
  );
}

const STATE_KEY = {
  queued: 'queued',
  running: 'running',
  done: 'done',
  error: 'error',
  canceled: 'canceled',
} as const;

/**
 * The jobs of this session: a button in the top bar (with the progress of the running one) that
 * opens the queue. Starting an export from the Export dialog opens the queue by itself.
 */
export function RenderQueue() {
  const jobs = useV((s) => s.jobs);
  const open = useV((s) => s.dialog === 'queue');
  const active = jobs.filter((j) => j.state === 'running' || j.state === 'queued');
  const running = jobs.find((j) => j.state === 'running');
  if (!jobs.length) return null;
  const pct = running ? Math.round(running.progress * 100) : null;
  return (
    <div className="vs-queue-wrap">
      <Button
        variant="ghost"
        className={`vs-queue-btn ${open ? 'on' : ''}`}
        aria-label={pct != null ? `${tv('queue')} · ${pct} %` : tv('queue')}
        aria-haspopup="dialog"
        start={active.length ? <Spinner size="sm" /> : <Icon name="film" size={14} />}
        onClick={() => setV({ dialog: 'queue' })}
      >
        <span className="vs-queue-label" aria-hidden="true">
          {pct != null ? `${pct} %` : tv('showQueue')}
        </span>
        {active.length > 0 && (
          <span className="vs-count" aria-hidden="true">
            {active.length}
          </span>
        )}
      </Button>
    </div>
  );
}

/**
 * Opened by the Export dialog, the queue has no opener left to give the focus back to: it goes to
 * the queue button of the top bar.
 */
function closeQueue(): void {
  setV({ dialog: null });
  requestAnimationFrame(() => {
    const at = document.activeElement;
    if (!at || at === document.body) document.querySelector<HTMLElement>('.vs-queue-btn')?.focus();
  });
}

/** The render queue: the last six jobs, newest first, with cancel / open folder / remove. */
export function RenderQueueDialog() {
  const jobs = useV((s) => s.jobs);
  return (
    <Modal layer="studio" size="sm" title={tv('queue')} onClose={closeQueue}>
      {jobs.length ? (
        <div className="vs-queue-list" aria-live="polite">
          {jobs
            .slice(-6)
            .reverse()
            .map((j) => (
              <JobRow key={j.id} job={j} />
            ))}
        </div>
      ) : (
        <p className="vs-dim">{tv('queueEmpty')}</p>
      )}
    </Modal>
  );
}

function JobRow({ job }: { job: VideoJobView }) {
  const pct = Math.round(job.progress * 100);
  const name = job.out.split(/[\\/]/).pop();
  return (
    <div className={`vs-job vs-job-${job.state}`}>
      <div className="vs-job-top">
        <span className="vs-ellipsis" title={job.out}>
          {name}
        </span>
        <span className="vs-dim">
          {tv(STATE_KEY[job.state])}
          {job.state === 'running' &&
            ` · ${pct} %${job.eta != null ? ` · ${tv('eta', { t: fmtDuration(job.eta) })}` : ''}`}
        </span>
      </div>
      {(job.state === 'running' || job.state === 'queued') && (
        <ProgressBar
          size="sm"
          value={job.state === 'running' ? job.progress : null}
          label={name ?? job.out}
        />
      )}
      {job.state === 'error' && (
        <div className="vs-warn vs-job-err" role="alert">
          {job.error}
        </div>
      )}
      {job.state === 'done' && job.warning && (
        <div className="vs-warn vs-job-err" role="status">
          {job.warning}
        </div>
      )}
      {job.state === 'done' && !!job.files?.length && (
        <div className="vs-dim vs-job-files">
          {tv('jobFiles', { names: job.files.map((f) => f.split(/[\\/]/).pop()).join(', ') })}
        </div>
      )}
      <div className="vs-job-actions">
        {(job.state === 'running' || job.state === 'queued') && (
          <Button size="sm" onClick={() => void api().video.cancel(job.id)}>
            {tv('cancelJob')}
          </Button>
        )}
        {job.state === 'done' && (
          <Button size="sm" onClick={() => void api().video.reveal(job.out)}>
            {tv('openFolder')}
          </Button>
        )}
        {job.state !== 'running' && job.state !== 'queued' && (
          <IconButton
            size="sm"
            aria-label={tv('removeJob', { name: name ?? job.out })}
            icon={<Icon name="x" size={11} />}
            onClick={() => setV((s) => ({ jobs: s.jobs.filter((x) => x.id !== job.id) }))}
          />
        )}
      </div>
    </div>
  );
}
