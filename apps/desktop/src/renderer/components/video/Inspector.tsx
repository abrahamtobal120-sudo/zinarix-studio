import { useEffect, useState, useSyncExternalStore } from 'react';
import type {
  Clip,
  Ease,
  KeyProp,
  MediaItem,
  Transform,
  VideoProject,
} from '../../../shared/video';
import { rampGroup } from '../../../shared/videoRamp';
import type {
  AnimKind,
  ClipAnim,
  EffectKey,
  TextFont,
  TextSpec,
  Transition,
  TransitionKind,
} from '../../../shared/videoFx';
import {
  ANIM_KINDS,
  ANIM_MAX,
  EFFECT_KEYS,
  EFFECT_RANGE,
  TEXT_FONTS,
  TEXT_MAX,
  TRANSITION_DEFAULT,
  TRANSITION_KINDS,
  TRANSITION_MAX,
  TRANSITION_MIN,
  animLengths,
  isHex,
} from '../../../shared/videoFx';
import { FONT_FAMILY } from './textDraw';
import {
  EASES,
  MEDIA_ALT_MAX,
  MEDIA_DESC_MAX,
  SPEED_MAX,
  SPEED_MIN,
  canDetachAudio,
  clearKeys,
  clipDur,
  clipEnd,
  editTransformAt,
  hasKeyframes,
  isAnimated,
  keyAt,
  keyTimes,
  mediaOf,
  projectDuration,
  removeKey,
  resetTransform,
  setClipSpeed,
  setAnim,
  setEffect,
  setEffects,
  setFades,
  setKey,
  setMediaText,
  setTransition,
  trackOf,
  transitionWindow,
  updateText,
  setTransform,
  speedOf,
  timecode,
  transformAt,
  updateClip,
} from '../../../shared/video';
import { api, toast } from '../../store';
import { detachSelectedAudio } from './Timeline';
import { Icon } from '../Icon';
import { type VideoKey, fmtBytes, fmtDuration, kindLabel, tv } from './strings';
import { RampSection } from './RampSection';
import { AutoZoomSection } from './AutoZoomSection';
import { ProxySettings } from './ProxySettings';
import { commit, commitMerged, getV, seek, setV, subscribeV, useV } from './videoStore';

export function Inspector() {
  const project = useV((s) => s.project);
  const selection = useV((s) => s.selection);
  const one = selection.length === 1 ? project.clips.find((c) => c.id === selection[0]) : undefined;
  // Fase 4B: the whole ramp selected (clicking a step selects them all) reads as its first step.
  const ramp = !one && selection.length > 1 ? rampSelection(project, selection) : undefined;
  const clip = one ?? ramp;
  const media = clip ? mediaOf(project, clip.mediaId) : undefined;
  const visual = !!clip && trackOf(project, clip.trackId)?.kind === 'video';
  // F6.4.1: a file chosen in the library, shown while no clip is selected.
  const mediaSel = useV((s) => s.mediaSel);
  const picked = !selection.length && mediaSel ? mediaOf(project, mediaSel) : undefined;

  return (
    <div className="vs-inspector">
      <div className="vs-panel-title">{tv('inspector')}</div>
      {clip && clip.text ? (
        <div className="vs-props">
          <Row label={tv('clipSource')}>
            <span>{tv('textClip')}</span>
          </Row>
          <Row label={tv('clipStart')}>
            <code>{timecode(clip.start, project.fps)}</code>
          </Row>
          <Row label={tv('clipDuration')}>
            <code>{timecode(clipDur(clip), project.fps)}</code>
          </Row>
          <TextSection clip={clip} />
          <TransformSection clip={clip} />
          <AnimSection clip={clip} />
          <TransitionSection clip={clip} />
          <EffectsSection clip={clip} />
          <FadeSection clip={clip} />
        </div>
      ) : ramp && media ? (
        <div className="vs-props">
          <Row label={tv('clipSource')}>
            <span className="vs-ellipsis" title={media.path}>
              {media.name}
            </span>
          </Row>
          <RampSection key={ramp.ramp?.group} clip={ramp} />
          <AccessSection media={media} />
        </div>
      ) : clip && media ? (
        <div className="vs-props">
          <Row label={tv('clipSource')}>
            <span className="vs-ellipsis" title={media.path}>
              {media.name}
            </span>
          </Row>
          <Row label={tv('clipStart')}>
            <code>{timecode(clip.start, project.fps)}</code>
          </Row>
          <Row label={tv('clipDuration')}>
            <code>{timecode(clipDur(clip), project.fps)}</code>
          </Row>
          {media.kind !== 'image' && (
            <Row label={tv('clipIn')}>
              <code>{timecode(clip.in, project.fps)}</code>
            </Row>
          )}
          {media.hasAudio && (
            <div className="vs-prop-block">
              <label className="vs-prop-label" htmlFor="vs-vol">
                {tv('volume')} · {Math.round(clip.volume * 100)} %
              </label>
              <input
                id="vs-vol"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={clip.volume}
                onChange={(e) =>
                  commitMerged(
                    updateClip(getV().project, clip.id, { volume: Number(e.target.value) }),
                    `${tv('volume')} ${clip.id}`,
                  )
                }
              />
            </div>
          )}
          {canDetachAudio(project, clip) && (
            <div className="vs-prop-block">
              <button onClick={detachSelectedAudio} title={tv('detachAudio')}>
                <Icon name="link" size={13} /> {tv('kDetach')}
              </button>
            </div>
          )}
          {visual && (media.hasVideo || media.kind === 'image') && <TransformSection clip={clip} />}
          {media.kind !== 'image' && <SpeedSection clip={clip} />}
          {visual && media.kind === 'video' && <AutoZoomSection clip={clip} media={media} />}
          {visual && (media.hasVideo || media.kind === 'image') && (
            <>
              <AnimSection clip={clip} />
              <TransitionSection clip={clip} />
              <EffectsSection clip={clip} />
            </>
          )}
          {(media.hasVideo || media.hasAudio || media.kind === 'image') && (
            <FadeSection clip={clip} />
          )}
          <AccessSection media={media} />
        </div>
      ) : selection.length > 1 ? (
        <p className="vs-dim vs-pad">{tv('inspectorMulti', { n: selection.length })}</p>
      ) : picked ? (
        <MediaInfo media={picked} />
      ) : (
        <ProjectInfo />
      )}
    </div>
  );
}

/** The first step when the selection is exactly one speed ramp. */
function rampSelection(p: VideoProject, ids: string[]): Clip | undefined {
  const first = p.clips.find((c) => c.id === ids[0]);
  if (!first?.ramp) return undefined;
  const group = rampGroup(p, first.id);
  return group.length === ids.length && group.every((c) => ids.includes(c.id))
    ? group[0]
    : undefined;
}

/** F6.4.1: a file chosen in the library (not a clip): what it is and its accessibility texts. */
function MediaInfo({ media }: { media: MediaItem }) {
  return (
    <div className="vs-props">
      <Row label={tv('clipSource')}>
        <span className="vs-ellipsis" title={media.path}>
          {media.name}
        </span>
      </Row>
      {media.kind !== 'image' && (
        <Row label={tv('clipDuration')}>
          <code>{fmtDuration(media.duration)}</code>
        </Row>
      )}
      <AccessSection media={media} />
    </div>
  );
}

/**
 * F6.4.1: alternative text and long description of the clip's file. Both live on the media
 * item, so every clip of the file shares them; typing folds into one undo step per field.
 */
function AccessSection({ media }: { media: MediaItem }) {
  const edit = (patch: { alt?: string; description?: string }, what: string) =>
    commitMerged(
      setMediaText(getV().project, media.id, patch),
      `${tv('editMediaText')} ${what} ${media.id}`,
    );
  return (
    <>
      <div className="vs-panel-sub">{tv('secAccess')}</div>
      <div className="vs-prop-block">
        <label className="vs-prop-label" htmlFor="vs-alt">
          {tv('altText')}
        </label>
        <input
          id="vs-alt"
          className="vs-textarea"
          type="text"
          maxLength={MEDIA_ALT_MAX}
          value={media.alt ?? ''}
          placeholder={media.name}
          aria-describedby="vs-alt-hint"
          onChange={(e) => edit({ alt: e.target.value }, 'alt')}
        />
        <p id="vs-alt-hint" className="vs-dim vs-note">
          {tv('altHint')}
        </p>
      </div>
      <div className="vs-prop-block">
        <label className="vs-prop-label" htmlFor="vs-desc">
          {tv('mediaDesc')}
        </label>
        <textarea
          id="vs-desc"
          className="vs-textarea"
          rows={4}
          maxLength={MEDIA_DESC_MAX}
          value={media.description ?? ''}
          aria-describedby="vs-desc-hint"
          onChange={(e) => edit({ description: e.target.value }, 'description')}
        />
        <p id="vs-desc-hint" className="vs-dim vs-note">
          {tv('mediaDescHint')} {tv('mediaInspectorHint')}
        </p>
      </div>
    </>
  );
}

function ProjectInfo() {
  const p = useV((s) => s.project);
  const tools = useV((s) => s.tools);
  const [cache, setCache] = useState<number | null>(null);
  useEffect(() => {
    void api()
      .video.cacheSize()
      .then(setCache)
      .catch(() => undefined);
  }, []);
  return (
    <div className="vs-props">
      <p className="vs-dim vs-pad">{tv('inspectorEmpty')}</p>
      <div className="vs-panel-sub">{tv('projectSettings')}</div>
      <Row label={tv('resolution')}>
        <code>
          {p.width}×{p.height}
        </code>
      </Row>
      <Row label={tv('fps')}>
        <code>{p.fps}</code>
      </Row>
      <Row label={tv('duration')}>
        <code>{fmtDuration(projectDuration(p))}</code>
      </Row>
      <Row label="FFmpeg">
        <span
          className={`vs-ellipsis ${tools?.ffmpeg ? 'vs-ok' : 'vs-warn'}`}
          title={tools?.version ?? undefined}
        >
          {tools
            ? tools.ffmpeg
              ? // "6.1.1-essentials_build-www.gyan.dev" → "6.1.1"
                (tools.version?.split(/[-_]/)[0] ?? '✓')
              : '—'
            : '…'}
        </span>
      </Row>
      <Row label={tv('cache')}>
        <span className="vs-cache">
          <code>{cache == null ? '…' : fmtBytes(cache)}</code>
          <button
            className="vs-mini"
            onClick={async () => {
              // Proxies live in the cache too: stop the running ones first.
              await api().video.proxyCancel(null);
              await api().video.clearCache();
              setV({ proxies: {}, proxyProg: {} });
              setCache(0);
              toast(tv('cacheCleared'));
            }}
          >
            {tv('clearCache')}
          </button>
        </span>
      </Row>
      <ProxySettings />
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="vs-prop">
      <span className="vs-prop-label">{label}</span>
      <span className="vs-prop-value">{children}</span>
    </div>
  );
}

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** A labelled slider with a number box; drags fold into one undo step. */
function Slider({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  factor = 1,
  extra,
  onChange,
}: {
  /** Shown next to the label (keyframe controls). */
  extra?: React.ReactNode;
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  /** Shown value = stored × factor (e.g. 0.5 shown as 50 %). */
  factor?: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="vs-prop-block">
      <div className="vs-slider-head">
        <span className="vs-label-keys">
          <label className="vs-prop-label" htmlFor={id}>
            {label}
          </label>
          {extra}
        </span>
        <span className="vs-num">
          <input
            type="number"
            className="vs-num-input"
            aria-label={label}
            value={Math.round(value * factor * 100) / 100}
            step={step * factor}
            onChange={(e) => {
              const v = Number(e.target.value) / factor;
              if (e.target.value !== '' && Number.isFinite(v))
                onChange(Math.min(max, Math.max(min, v)));
            }}
          />
          <span className="vs-dim">{unit}</span>
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

/** Where keys go: the playhead, kept inside the clip. */
function keyTimeFor(clip: Clip, playhead: number): number {
  return Math.min(Math.max(playhead, clip.start), clipEnd(clip));
}

/** The diamond (add / remove a key here), the ease of that key, and stop animating. */
function KeyControls({ clip, prop, t }: { clip: Clip; prop: KeyProp; t: number }) {
  const fps = useV((s) => s.project.fps);
  const animated = isAnimated(clip, prop);
  const key = animated ? keyAt(clip, prop, t, fps) : undefined;
  const label = key ? tv('keyRemove') : animated ? tv('keyAdd') : tv('keyStart');
  return (
    <span className="vs-keys">
      <button
        className={`vs-key ${key ? 'on' : animated ? 'animated' : ''}`}
        title={label}
        aria-label={`${label} · ${tv(PROP_LABEL[prop])}`}
        aria-pressed={!!key}
        onClick={() =>
          commit(
            key
              ? removeKey(getV().project, clip.id, prop, t)
              : setKey(getV().project, clip.id, prop, t),
            tv('editKey'),
          )
        }
      >
        ◆
      </button>
      {key && (
        <select
          className="vs-ease"
          title={tv('keyEase')}
          aria-label={tv('keyEase')}
          value={key.ease ?? 'linear'}
          onChange={(e) =>
            commit(
              setKey(getV().project, clip.id, prop, t, key.v, e.target.value as Ease),
              tv('editKey'),
            )
          }
        >
          {EASES.map((e) => (
            <option key={e} value={e}>
              {tv(EASE_LABEL[e])}
            </option>
          ))}
        </select>
      )}
      {animated && (
        <button
          className="vs-key-clear"
          title={tv('keyClear')}
          aria-label={`${tv('keyClear')} · ${tv(PROP_LABEL[prop])}`}
          onClick={() => commit(clearKeys(getV().project, clip.id, prop, t), tv('editKey'))}
        >
          ×
        </button>
      )}
    </span>
  );
}

const PROP_LABEL: Record<KeyProp, VideoKey> = {
  x: 'posX',
  y: 'posY',
  scale: 'scale',
  rotation: 'rotation',
  opacity: 'opacity',
};
const EASE_LABEL: Record<Ease, VideoKey> = {
  linear: 'easeLinear',
  ease: 'easeEase',
  in: 'easeIn',
  out: 'easeOut',
  back: 'easeBack',
  hold: 'easeHold',
  bezier: 'easeBezier',
};

const SLIDERS: {
  prop: KeyProp;
  id: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  factor?: number;
}[] = [
  { prop: 'x', id: 'vs-tx', min: -1, max: 1, step: 0.005, unit: '%', factor: 100 },
  { prop: 'y', id: 'vs-ty', min: -1, max: 1, step: 0.005, unit: '%', factor: 100 },
  { prop: 'scale', id: 'vs-ts', min: 0.05, max: 4, step: 0.01, unit: '%', factor: 100 },
  { prop: 'rotation', id: 'vs-tr', min: -360, max: 360, step: 1, unit: '°' },
  { prop: 'opacity', id: 'vs-to', min: 0, max: 1, step: 0.01, unit: '%', factor: 100 },
];

/** How often the inspector re-reads the playhead while it plays (4 times a second). */
const PLAYHEAD_READ_MS = 250;
let coarsePlayhead = 0;
let coarseReadAt = 0;
/** Paused, the exact playhead; playing, the last timed reading (refreshed by the subscription). */
function readCoarsePlayhead(): number {
  const s = getV();
  if (!s.playing) coarsePlayhead = s.playhead;
  return coarsePlayhead;
}
function subscribeCoarsePlayhead(l: () => void): () => void {
  return subscribeV(() => {
    const now = performance.now();
    if (now - coarseReadAt >= PLAYHEAD_READ_MS) {
      coarsePlayhead = getV().playhead;
      coarseReadAt = now;
    }
    l();
  });
}
/**
 * The playhead for the inspector: exact while paused (scrubbing, stepping, the frame playback
 * stopped on), re-read 4 times a second while playing so playback does not redraw it per frame.
 */
function useCoarsePlayhead(): number {
  return useSyncExternalStore(subscribeCoarsePlayhead, readCoarsePlayhead);
}

function TransformSection({ clip }: { clip: Clip }) {
  const playhead = useCoarsePlayhead();
  const t = keyTimeFor(clip, playhead);
  const inside = playhead >= clip.start && playhead <= clipEnd(clip);
  const tr = transformAt(clip, t);
  const times = keyTimes(clip);
  const prev = [...times].reverse().find((k) => k < playhead - 1e-4);
  const next = times.find((k) => k > playhead + 1e-4);
  // Slider drags fold into one undo step per property and key time.
  const set = (patch: Partial<Transform>, what: string) =>
    commitMerged(
      editTransformAt(getV().project, clip.id, patch, t),
      `${tv('editTransform')} ${what} ${clip.id} ${t.toFixed(3)}`,
    );
  const flip = (patch: Partial<Transform>, label: string) =>
    commit(setTransform(getV().project, clip.id, patch), label);
  return (
    <>
      <div className="vs-panel-sub vs-sub-row">
        <span>{tv('secTransform')}</span>
        <span className="vs-keynav">
          {times.length > 0 && (
            <>
              <button
                className="vs-mini"
                disabled={prev === undefined}
                title={tv('keyPrev')}
                aria-label={tv('keyPrev')}
                onClick={() => prev !== undefined && seek(prev)}
              >
                ◀◆
              </button>
              <button
                className="vs-mini"
                disabled={next === undefined}
                title={tv('keyNext')}
                aria-label={tv('keyNext')}
                onClick={() => next !== undefined && seek(next)}
              >
                ◆▶
              </button>
            </>
          )}
          <button
            className="vs-mini"
            disabled={!clip.transform && !clip.keyframes}
            onClick={() => commit(resetTransform(getV().project, clip.id), tv('editTransform'))}
          >
            {tv('resetTransform')}
          </button>
        </span>
      </div>
      {!inside && hasKeyframes(clip) && <p className="vs-dim vs-note">{tv('keyOutside')}</p>}
      {SLIDERS.map((s) => (
        <Slider
          key={s.prop}
          id={s.id}
          label={tv(PROP_LABEL[s.prop])}
          value={tr[s.prop]}
          min={s.min}
          max={s.max}
          step={s.step}
          unit={s.unit}
          factor={s.factor}
          extra={<KeyControls clip={clip} prop={s.prop} t={t} />}
          onChange={(v) => set({ [s.prop]: v }, s.prop)}
        />
      ))}
      <div className="vs-prop-block vs-toggles">
        <label>
          <input
            type="checkbox"
            checked={tr.flipH}
            onChange={(e) => flip({ flipH: e.target.checked }, tv('flipH'))}
          />
          {tv('flipH')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={tr.flipV}
            onChange={(e) => flip({ flipV: e.target.checked }, tv('flipV'))}
          />
          {tv('flipV')}
        </label>
      </div>
    </>
  );
}

function SpeedSection({ clip }: { clip: Clip }) {
  const sp = speedOf(clip);
  // Fase 4B: on a ramp step the fixed speed would change one step only: show the ramp instead.
  if (clip.ramp) return <RampSection clip={clip} />;
  return (
    <>
      <div className="vs-panel-sub">{tv('secSpeed')}</div>
      <Slider
        id="vs-sp"
        label={tv('secSpeed')}
        value={sp}
        min={SPEED_MIN}
        max={SPEED_MAX}
        step={0.05}
        unit="×"
        onChange={(v) =>
          commitMerged(setClipSpeed(getV().project, clip.id, v), `${tv('editSpeed')} ${clip.id}`)
        }
      />
      <div className="vs-prop-block vs-chips" role="group" aria-label={tv('secSpeed')}>
        {SPEEDS.map((v) => (
          <button
            key={v}
            className={`vs-chip ${Math.abs(v - sp) < 1e-6 ? 'active' : ''}`}
            aria-pressed={Math.abs(v - sp) < 1e-6}
            onClick={() => commit(setClipSpeed(getV().project, clip.id, v), tv('editSpeed'))}
          >
            {v}×
          </button>
        ))}
      </div>
      <p className="vs-dim vs-note">{tv('speedNote')}</p>
      <RampSection clip={clip} />
    </>
  );
}

function FadeSection({ clip }: { clip: Clip }) {
  const max = Math.max(0.1, Math.min(10, clipDur(clip)));
  const set = (patch: { fadeIn?: number; fadeOut?: number }, what: string) =>
    commitMerged(setFades(getV().project, clip.id, patch), `${tv('editFade')} ${what} ${clip.id}`);
  return (
    <>
      <div className="vs-panel-sub">{tv('secFades')}</div>
      <Slider
        id="vs-fi"
        label={tv('fadeIn')}
        value={clip.fadeIn ?? 0}
        min={0}
        max={max}
        step={0.05}
        unit="s"
        onChange={(fadeIn) => set({ fadeIn }, 'in')}
      />
      <Slider
        id="vs-fo"
        label={tv('fadeOut')}
        value={clip.fadeOut ?? 0}
        min={0}
        max={max}
        step={0.05}
        unit="s"
        onChange={(fadeOut) => set({ fadeOut }, 'out')}
      />
    </>
  );
}

// ---------------- phase 2: text, animation, transition, effects ----------------

function TextSection({ clip }: { clip: Clip }) {
  const spec = clip.text!;
  const edit = (patch: Partial<TextSpec>, what: string, merge = true) =>
    (merge ? commitMerged : commit)(
      updateText(getV().project, clip.id, patch),
      `${tv('editText')} ${what} ${clip.id}`,
    );
  return (
    <>
      <div className="vs-panel-sub">{tv('secText')}</div>
      <div className="vs-prop-block">
        <label className="vs-prop-label" htmlFor="vs-txt">
          {tv('textContent')}
        </label>
        <textarea
          id="vs-txt"
          className="vs-textarea"
          rows={3}
          maxLength={TEXT_MAX}
          value={spec.content}
          onChange={(e) => edit({ content: e.target.value }, 'content')}
        />
      </div>
      <div className="vs-prop">
        <label className="vs-prop-label" htmlFor="vs-font">
          {tv('textFont')}
        </label>
        <select
          id="vs-font"
          className="vs-select"
          value={spec.font}
          onChange={(e) => edit({ font: e.target.value as TextFont }, 'font', false)}
        >
          {TEXT_FONTS.map((f) => (
            <option key={f} value={f} style={{ fontFamily: FONT_FAMILY[f] }}>
              {tv(`font_${f}` as VideoKey)}
            </option>
          ))}
        </select>
      </div>
      <Slider
        id="vs-tsz"
        label={tv('textSize')}
        value={spec.size}
        min={0.02}
        max={0.3}
        step={0.005}
        unit="%"
        factor={100}
        onChange={(size) => edit({ size }, 'size')}
      />
      <div className="vs-prop">
        <label className="vs-prop-label" htmlFor="vs-tcol">
          {tv('textColor')}
        </label>
        <input
          id="vs-tcol"
          type="color"
          className="vs-color"
          value={spec.color}
          onChange={(e) => isHex(e.target.value) && edit({ color: e.target.value }, 'color')}
        />
      </div>
      <div className="vs-prop-block vs-toggles">
        <label>
          <input
            type="checkbox"
            checked={spec.bold}
            onChange={(e) => edit({ bold: e.target.checked }, 'bold', false)}
          />
          {tv('textBold')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={spec.italic}
            onChange={(e) => edit({ italic: e.target.checked }, 'italic', false)}
          />
          {tv('textItalic')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!spec.shadow}
            onChange={(e) => edit({ shadow: e.target.checked || undefined }, 'shadow', false)}
          />
          {tv('textShadow')}
        </label>
      </div>
      <div className="vs-prop-block vs-chips" role="group" aria-label={tv('textAlign')}>
        {(['left', 'center', 'right'] as const).map((a) => (
          <button
            key={a}
            className={`vs-chip ${spec.align === a ? 'active' : ''}`}
            aria-pressed={spec.align === a}
            onClick={() => edit({ align: a }, 'align', false)}
          >
            {tv(`align_${a}` as VideoKey)}
          </button>
        ))}
      </div>
      <div className="vs-prop">
        <label className="vs-prop-label vs-check">
          <input
            type="checkbox"
            checked={!!spec.stroke}
            onChange={(e) =>
              edit(
                { stroke: e.target.checked ? { color: '#000000', width: 0.1 } : undefined },
                'stroke',
                false,
              )
            }
          />
          {tv('textStroke')}
        </label>
        {spec.stroke && (
          <input
            type="color"
            className="vs-color"
            aria-label={tv('textStroke')}
            value={spec.stroke.color}
            onChange={(e) =>
              isHex(e.target.value) &&
              edit({ stroke: { ...spec.stroke!, color: e.target.value } }, 'strokeColor')
            }
          />
        )}
      </div>
      {spec.stroke && (
        <Slider
          id="vs-tsw"
          label={tv('textStroke')}
          value={spec.stroke.width}
          min={0.01}
          max={0.4}
          step={0.01}
          unit="%"
          factor={100}
          onChange={(width) => edit({ stroke: { ...spec.stroke!, width } }, 'strokeWidth')}
        />
      )}
      <div className="vs-prop">
        <label className="vs-prop-label vs-check">
          <input
            type="checkbox"
            checked={!!spec.bg}
            onChange={(e) => edit({ bg: e.target.checked ? '#1f6feb' : undefined }, 'bg', false)}
          />
          {tv('textBg')}
        </label>
        {spec.bg && (
          <input
            type="color"
            className="vs-color"
            aria-label={tv('textBg')}
            value={spec.bg}
            onChange={(e) => isHex(e.target.value) && edit({ bg: e.target.value }, 'bgColor')}
          />
        )}
      </div>
    </>
  );
}

function AnimSection({ clip }: { clip: Clip }) {
  const a = clip.anim ?? {};
  const { inD, outD } = animLengths(clip.anim, clipDur(clip));
  const set = (patch: Partial<ClipAnim>, what: string, merge = false) =>
    (merge ? commitMerged : commit)(
      setAnim(getV().project, clip.id, patch),
      `${tv('editAnim')} ${what} ${clip.id}`,
    );
  const max = Math.max(0.1, Math.min(ANIM_MAX, clipDur(clip)));
  const side = (which: 'in' | 'out') => {
    const kind = (which === 'in' ? a.in : a.out) ?? 'none';
    const d = which === 'in' ? inD : outD;
    return (
      <>
        <div className="vs-prop">
          <label className="vs-prop-label" htmlFor={`vs-anim-${which}`}>
            {tv(which === 'in' ? 'animIn' : 'animOut')}
          </label>
          <select
            id={`vs-anim-${which}`}
            className="vs-select"
            value={kind}
            onChange={(e) => set({ [which]: e.target.value as AnimKind }, which)}
          >
            {ANIM_KINDS.map((k) => (
              <option key={k} value={k}>
                {kindLabel('anim', k)}
              </option>
            ))}
          </select>
        </div>
        {kind !== 'none' && (
          <Slider
            id={`vs-anim-${which}-d`}
            label={tv('animDur')}
            value={d}
            min={0.1}
            max={max}
            step={0.05}
            unit="s"
            onChange={(v) => set({ [which === 'in' ? 'inD' : 'outD']: v }, `${which}D`, true)}
          />
        )}
      </>
    );
  };
  return (
    <>
      <div className="vs-panel-sub">{tv('secAnim')}</div>
      {side('in')}
      {side('out')}
    </>
  );
}

function TransitionSection({ clip }: { clip: Clip }) {
  const project = useV((s) => s.project);
  const tr = clip.transition;
  const w = transitionWindow(project, clip);
  const set = (next: Transition | undefined, merge = false) =>
    (merge ? commitMerged : commit)(
      setTransition(getV().project, clip.id, next),
      `${tv('editTransition')} ${clip.id}`,
    );
  return (
    <>
      <div className="vs-panel-sub">{tv('secTransition')}</div>
      <div className="vs-prop">
        <label className="vs-prop-label" htmlFor="vs-tr">
          {tv('editTransition')}
        </label>
        <select
          id="vs-tr"
          className="vs-select"
          value={tr?.kind ?? ''}
          onChange={(e) =>
            set(
              e.target.value === 'custom'
                ? tr
                : e.target.value
                  ? { kind: e.target.value as TransitionKind, d: tr?.d ?? TRANSITION_DEFAULT }
                  : undefined,
            )
          }
        >
          <option value="">{tv('trNone')}</option>
          {TRANSITION_KINDS.map((k) => (
            <option key={k} value={k}>
              {kindLabel('tr', k)}
            </option>
          ))}
          {tr?.kind === 'custom' && (
            <option value="custom">{tr.def?.name ?? tv('trCustom')}</option>
          )}
        </select>
      </div>
      {tr && (
        <>
          <Slider
            id="vs-tr-d"
            label={tv('trDur')}
            value={w?.d ?? tr.d}
            min={TRANSITION_MIN}
            max={TRANSITION_MAX}
            step={0.05}
            unit="s"
            onChange={(d) => set({ ...tr, d }, true)}
          />
          <p className="vs-dim vs-note">{w?.prev ? tv('trJoin') : tv('trReveal')}</p>
        </>
      )}
    </>
  );
}

const FX_UI: Record<EffectKey, { step: number; unit: string; factor?: number }> = {
  brightness: { step: 0.01, unit: '%', factor: 100 },
  contrast: { step: 0.01, unit: '%', factor: 100 },
  saturation: { step: 0.01, unit: '%', factor: 100 },
  hue: { step: 1, unit: '°' },
  sepia: { step: 0.01, unit: '%', factor: 100 },
  grayscale: { step: 0.01, unit: '%', factor: 100 },
  blur: { step: 0.5, unit: 'px' },
};

function EffectsSection({ clip }: { clip: Clip }) {
  const fx = clip.effects ?? {};
  return (
    <>
      <div className="vs-panel-sub vs-sub-row">
        <span>{tv('secEffects')}</span>
        <button
          className="vs-mini"
          disabled={!clip.effects}
          onClick={() =>
            commit(setEffects(getV().project, new Set([clip.id]), undefined), tv('editEffects'))
          }
        >
          {tv('fxReset')}
        </button>
      </div>
      {EFFECT_KEYS.map((k) => (
        <Slider
          key={k}
          id={`vs-fx-${k}`}
          label={tv(`fx_${k}` as VideoKey)}
          value={fx[k] ?? 0}
          min={EFFECT_RANGE[k][0]}
          max={EFFECT_RANGE[k][1]}
          step={FX_UI[k].step}
          unit={FX_UI[k].unit}
          factor={FX_UI[k].factor}
          onChange={(v) =>
            commitMerged(
              setEffect(getV().project, clip.id, k, v),
              `${tv('editEffects')} ${k} ${clip.id}`,
            )
          }
        />
      ))}
    </>
  );
}
