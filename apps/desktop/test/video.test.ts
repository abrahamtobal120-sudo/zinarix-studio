import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  VideoService,
  findFfmpeg,
  fromStored,
  parseProbe,
  toStored,
} from '../src/main/video/video.js';
import type { VideoJob } from '../src/main/video/video.js';
import {
  MEDIA_ALT_MAX,
  MEDIA_DESC_MAX,
  addMarker,
  addTextClip,
  clearKeys,
  mediaLabel,
  mediaSeenAt,
  setMediaText,
  editTransformAt,
  interpKeys,
  keyTimes,
  removeKey,
  resetTransform,
  setKey,
  transformAt,
  clipEnd,
  defaultExport,
  fits,
  insertMedia,
  moveClips,
  newProject,
  projectDuration,
  removeClips,
  setClipSpeed,
  setFades,
  setTransform,
  snap,
  snapPoints,
  splitAt,
  timecode,
  trimClip,
  validProject,
} from '../src/shared/video.js';
import type { MediaItem, VideoProject } from '../src/shared/video.js';
import { TEXT_PRESETS } from '../src/shared/videoFx.js';
import { buildRender, keyExpr } from '../src/shared/videoRender.js';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const tools = findFfmpeg(appRoot);
const dir = mkdtempSync(join(tmpdir(), 'zvs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const media = (over: Partial<MediaItem> = {}): MediaItem => ({
  id: 'm1',
  path: '/x/a.mp4',
  name: 'a.mp4',
  kind: 'video',
  duration: 10,
  width: 1920,
  height: 1080,
  fps: 30,
  hasVideo: true,
  hasAudio: true,
  size: 1,
  ...over,
});

function withClip(): { p: VideoProject; id: string } {
  const p0 = { ...newProject(), media: [media()] };
  const { project, clip } = insertMedia(p0, p0.media[0]!);
  return { p: project, id: clip!.id };
}

describe('video model', () => {
  it('places media on V1 and appends after the last clip', () => {
    const { p } = withClip();
    const v1 = p.tracks.find((t) => t.name === 'V1')!;
    expect(p.clips[0]!.trackId).toBe(v1.id);
    const second = insertMedia(p, p.media[0]!);
    expect(second.clip!.start).toBe(10);
    expect(projectDuration(second.project)).toBe(20);
  });

  it('splits at the playhead, keeping source times continuous', () => {
    const { p } = withClip();
    const { project, created } = splitAt(p, 4);
    expect(created).toHaveLength(1);
    const [a, b] = [...project.clips].sort((x, y) => x.start - y.start);
    expect([a!.in, a!.out, b!.start, b!.in, b!.out]).toEqual([0, 4, 4, 4, 10]);
  });

  it('ripple delete closes the gap; plain delete leaves it', () => {
    const { p } = withClip();
    const { project } = splitAt(p, 4);
    const left = project.clips.find((c) => c.start === 0)!;
    expect(projectDuration(removeClips(project, new Set([left.id]), true))).toBe(6);
    expect(projectDuration(removeClips(project, new Set([left.id]), false))).toBe(10);
  });

  it('refuses moves that overlap and allows free ones', () => {
    const { p } = withClip();
    const { project } = splitAt(p, 4);
    const left = project.clips.find((c) => c.start === 0)!;
    expect(moveClips(project, new Set([left.id]), 2)).toBeNull();
    const moved = moveClips(
      removeClips(project, new Set([project.clips.find((c) => c.start === 4)!.id])),
      new Set([left.id]),
      3,
    )!;
    expect(moved.clips[0]!.start).toBe(3);
    // V1 → V2 (one track up in display order is index -1).
    expect(moveClips(project, new Set([left.id]), 0, -1)).not.toBeNull();
  });

  it('trims within the media and the neighbours', () => {
    const { p, id } = withClip();
    expect(clipEnd(trimClip(p, id, 'right', 50).clips[0]!)).toBe(10);
    const t = trimClip(p, id, 'left', 2).clips[0]!;
    expect([t.start, t.in, t.out]).toEqual([2, 2, 10]);
    expect(trimClip(p, id, 'left', -5).clips[0]!.start).toBe(0);
    expect(fits(p, p.clips[0]!.trackId, 10, 12)).toBe(true);
  });

  it('snaps to edges and markers', () => {
    const { p } = withClip();
    const m = addMarker(p, 7.5);
    expect(snap(7.45, snapPoints(m, 0), 0.1)).toBe(7.5);
    expect(snap(5, snapPoints(m, 0), 0.1)).toBeNull();
    expect(timecode(83.5, 30)).toBe('00:01:23:15');
  });

  it('stores media paths relative to the project and validates files', () => {
    const p = { ...newProject(), media: [media({ path: join(dir, 'clips', 'a.mp4') })] };
    const stored = toStored(p, dir) as VideoProject;
    expect(stored.media[0]!.path).toBe('clips/a.mp4');
    expect(validProject(stored)).toBe(true);
    expect(validProject({ version: 2 })).toBe(false);
    const back = fromStored(stored, dir);
    expect(back.media[0]!.path).toBe(join(dir, 'clips', 'a.mp4'));
    expect(back.media[0]!.missing).toBe(true);
  });

  it('reads ffprobe output (audio-only, cover art ignored)', () => {
    const m = parseProbe(
      '/a/song.mp3',
      {
        format: { duration: '12.5' },
        streams: [
          { codec_type: 'audio' },
          { codec_type: 'video', width: 500, height: 500, disposition: { attached_pic: 1 } },
        ],
      },
      10,
    );
    expect([m.kind, m.hasVideo, m.hasAudio, m.duration]).toEqual(['audio', false, true, 12.5]);
  });

  it('builds a filter graph with one overlay per visible clip and a mix', () => {
    const { p } = withClip();
    const { project } = splitAt(p, 4);
    const plan = buildRender(project, { ...defaultExport(project), start: 0, end: 8 }, 'out.mp4');
    expect(plan.clips).toBe(2);
    expect(plan.filter.match(/overlay=/g)).toHaveLength(2);
    expect(plan.filter).toMatch(/amix=inputs=2/);
    expect(plan.inputs.filter((a) => a === '-i')).toHaveLength(2);
    expect(plan.output.at(-1)).toBe('out.mp4');
  });
});

describe('media alternative text (F6.4.1)', () => {
  /** What main does on save and open: toStored → JSON file → validProject → fromStored. */
  const saveAndOpen = (p: VideoProject): VideoProject => {
    const file = join(dir, 'alt.zvproj');
    writeFileSync(file, JSON.stringify(toStored(p, dir), null, 1), 'utf8');
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    expect(validProject(parsed)).toBe(true);
    return fromStored(parsed as VideoProject, dir);
  };

  it('opens a project saved before the fields existed', () => {
    const { p } = withClip();
    const old = JSON.parse(JSON.stringify(toStored(p, dir))) as {
      media: Record<string, unknown>[];
    };
    expect('alt' in old.media[0]! || 'description' in old.media[0]!).toBe(false);
    expect(validProject(old)).toBe(true);
    const back = saveAndOpen(fromStored(old as unknown as VideoProject, dir));
    expect(back.media[0]!.alt).toBeUndefined();
    expect(back.media[0]!.description).toBeUndefined();
    // No alternative text: the file name is the name.
    expect(mediaLabel(back.media[0]!)).toBe('a.mp4');
  });

  it('keeps the alternative text and the description across save and open', () => {
    const { p } = withClip();
    const q = setMediaText(p, 'm1', {
      alt: 'Una niña sopla las velas de su pastel',
      description: 'Interior, de noche. Siete velas; la familia canta alrededor de la mesa.',
    });
    const back = saveAndOpen(q);
    expect(back.media[0]!.alt).toBe('Una niña sopla las velas de su pastel');
    expect(back.media[0]!.description).toMatch(/^Interior, de noche/);
    expect(mediaLabel(back.media[0]!)).toBe('Una niña sopla las velas de su pastel');
  });

  it('edits only what is given, removes empty texts and caps the length', () => {
    const { p } = withClip();
    const a = setMediaText(p, 'm1', { alt: 'Perro', description: 'Un perro corre' });
    const b = setMediaText(a, 'm1', { alt: '   ' });
    expect('alt' in b.media[0]!).toBe(false);
    expect(b.media[0]!.description).toBe('Un perro corre');
    expect(setMediaText(b, 'm1', { description: 'Un perro corre' })).toBe(b);
    expect(setMediaText(b, 'nope', { alt: 'x' })).toBe(b);
    const long = setMediaText(p, 'm1', {
      alt: 'a'.repeat(MEDIA_ALT_MAX + 9),
      description: 'd'.repeat(MEDIA_DESC_MAX + 9),
    });
    expect(long.media[0]!.alt).toHaveLength(MEDIA_ALT_MAX);
    expect(long.media[0]!.description).toHaveLength(MEDIA_DESC_MAX);
    expect(validProject(long)).toBe(true);
    // Wrong types or texts over the limit are refused, not half-loaded.
    const bad = (m: Partial<MediaItem> | Record<string, unknown>) =>
      validProject({ ...p, media: [{ ...p.media[0]!, ...m }] });
    expect(bad({ alt: 3 })).toBe(false);
    expect(bad({ description: 'd'.repeat(MEDIA_DESC_MAX + 1) })).toBe(false);
  });

  it('names the viewer after the file seen on top, skipping titles', () => {
    const p0: VideoProject = {
      ...newProject(),
      media: [media(), media({ id: 'm2', name: 'b.png', kind: 'image', alt: 'Logo azul' })],
    };
    const base = insertMedia(p0, p0.media[0]!).project;
    expect(mediaSeenAt(base, 2)?.id).toBe('m1');
    expect(mediaSeenAt(base, 30)).toBeUndefined();
    // A picture on a track above covers the video.
    const v2 = base.tracks.find((t) => t.name === 'V2')!;
    const over = insertMedia(base, base.media[1]!, { trackId: v2.id, start: 1 }).project;
    const top = mediaSeenAt(over, 2)!;
    expect(mediaLabel(top)).toBe('Logo azul');
    // A title is drawn text, not media: what is below it keeps the name.
    const titled = addTextClip(base, { ...TEXT_PRESETS[0]!.spec, content: 'Hola' }, 0).project;
    expect(mediaSeenAt(titled, 2)?.id).toBe('m1');
  });
});

describe('clip speed, transform and fades', () => {
  it('speed changes the timeline length and keeps split/trim on the source', () => {
    const { p, id } = withClip();
    const fast = setClipSpeed(p, id, 2);
    const c = fast.clips[0]!;
    expect(clipEnd(c)).toBeCloseTo(5, 6);
    // Splitting at 2 s on the timeline cuts the source at 4 s.
    const { project } = splitAt(fast, 2);
    const [l, r] = [...project.clips].sort((a, b) => a.start - b.start);
    expect(l!.out).toBeCloseTo(4, 6);
    expect(r!.in).toBeCloseTo(4, 6);
    expect(clipEnd(r!)).toBeCloseTo(5, 6);
    // Trimming the right edge out to 8 s stops at the end of the media (10 s of source = 5 s).
    expect(clipEnd(trimClip(fast, id, 'right', 8).clips[0]!)).toBeCloseTo(5, 6);
  });

  it('slowing down never runs into the next clip', () => {
    const { p, id } = withClip();
    const two = insertMedia(p, p.media[0]!).project; // second clip at 10 s
    const slow = setClipSpeed(two, id, 0.5);
    const c = slow.clips.find((x) => x.id === id)!;
    expect(clipEnd(c)).toBeCloseTo(10, 6);
    expect(c.out).toBeCloseTo(5, 6);
    expect(setClipSpeed(p, id, 1).clips[0]!.speed).toBeUndefined();
  });

  it('keeps fades inside the clip and drops an identity transform', () => {
    const { p, id } = withClip();
    const f = setFades(setFades(p, id, { fadeIn: 7 }), id, { fadeOut: 7 });
    const c = f.clips[0]!;
    expect((c.fadeIn ?? 0) + (c.fadeOut ?? 0)).toBeLessThanOrEqual(10 + 1e-6);
    const moved = setTransform(p, id, { x: 0.25, rotation: 90 });
    expect(moved.clips[0]!.transform?.x).toBe(0.25);
    expect(setTransform(moved, id, { x: 0, rotation: 0 }).clips[0]!.transform).toBeUndefined();
  });

  it('puts speed, transform and fades in the graph, numbers only', () => {
    const { p, id } = withClip();
    let q = setClipSpeed(p, id, 2);
    q = setTransform(q, id, { scale: 0.5, rotation: 45, opacity: 0.5, flipH: true, x: 0.1 });
    q = setFades(q, id, { fadeIn: 1, fadeOut: 1 });
    // A hostile file must not inject filters through a field.
    q = {
      ...q,
      clips: q.clips.map((c) => ({
        ...c,
        transform: { ...c.transform!, y: '0;[0:v]evil' as unknown as number },
      })),
    };
    const plan = buildRender(q, defaultExport(q), '/out.mp4');
    expect(plan.inputs).toContain('10'); // 5 s on the timeline = 10 s of source
    expect(plan.filter).toContain('setpts=(PTS-STARTPTS)/2');
    expect(plan.filter).toContain('atempo=2');
    expect(plan.filter).toContain('hflip');
    expect(plan.filter).toContain('rotate=a=');
    expect(plan.filter).toContain('colorchannelmixer=aa=0.5');
    expect(plan.filter).toContain('fade=t=out:st=4:d=1:alpha=1');
    expect(plan.filter).toContain('afade=t=in:st=0:d=1');
    expect(plan.filter).not.toContain('evil');
  });
});

describe('video keyframes', () => {
  it('interpolates linear, smooth and hold, and holds outside the keys', () => {
    const keys = [
      { t: 0, v: 0 },
      { t: 2, v: 10, ease: 'ease' as const },
      { t: 4, v: 20, ease: 'hold' as const },
      { t: 6, v: 0 },
    ];
    expect(interpKeys(keys, -1)).toBe(0);
    expect(interpKeys(keys, 1)).toBeCloseTo(5, 6);
    expect(interpKeys(keys, 2.5)).toBeCloseTo(10 + 10 * 0.15625, 6); // smoothstep(0.25)
    expect(interpKeys(keys, 3)).toBeCloseTo(15, 6);
    expect(interpKeys(keys, 5)).toBe(20);
    expect(interpKeys(keys, 9)).toBe(0);
  });

  it('adds, edits and removes keys; sliders key only animated properties', () => {
    const { p, id } = withClip();
    let q = setKey(p, id, 'scale', 1); // first key takes the current value
    q = editTransformAt(q, id, { scale: 2, x: 0.3 }, 3); // scale animated → key; x static
    const c = q.clips[0]!;
    expect(c.keyframes?.scale?.map((k) => [k.t, k.v])).toEqual([
      [1, 1],
      [3, 2],
    ]);
    expect(c.transform?.x).toBe(0.3);
    expect(transformAt(c, 2).scale).toBeCloseTo(1.5, 6);
    expect(keyTimes(c)).toEqual([1, 3]);
    // Editing on an existing key changes it instead of adding another.
    q = editTransformAt(q, id, { scale: 3 }, 3);
    expect(q.clips[0]!.keyframes?.scale).toHaveLength(2);
    // Removing the last key keeps its value as the static one.
    q = removeKey(removeKey(q, id, 'scale', 1), id, 'scale', 3);
    expect(q.clips[0]!.keyframes).toBeUndefined();
    expect(q.clips[0]!.transform?.scale).toBe(3);
    // Clearing keeps the value at the playhead; reset drops everything.
    const r = clearKeys(
      setKey(setKey(p, id, 'opacity', 0, 0), id, 'opacity', 2, 1),
      id,
      'opacity',
      1,
    );
    expect(r.clips[0]!.transform?.opacity).toBeCloseTo(0.5, 6);
    expect(resetTransform(q, id).clips[0]!.transform).toBeUndefined();
  });

  it('keys stay on the same picture through split, trim and speed', () => {
    const { p, id } = withClip();
    let q = setKey(setKey(p, id, 'x', 2, 0), id, 'x', 6, 0.4);
    q = setClipSpeed(q, id, 2); // source 2 s / 6 s → timeline 1 s / 3 s
    expect(keyTimes(q.clips[0]!)).toEqual([1, 3]);
    const { project } = splitAt(q, 2);
    const [l, r] = [...project.clips].sort((a, b) => a.start - b.start);
    expect(transformAt(l!, 1.5).x).toBeCloseTo(0.1, 6);
    expect(transformAt(r!, 2.5).x).toBeCloseTo(0.3, 6);
    expect(keyTimes(r!)).toEqual([3]);
  });

  it('validates keys in project files', () => {
    const { p, id } = withClip();
    const q = setKey(setKey(p, id, 'rotation', 0, 0), id, 'rotation', 1, 90);
    expect(validProject(JSON.parse(JSON.stringify(q)))).toBe(true);
    const bad = (kf: unknown) =>
      validProject({ ...q, clips: q.clips.map((c) => ({ ...c, keyframes: kf })) });
    expect(
      bad({
        rotation: [
          { t: 1, v: 0 },
          { t: 0, v: 1 },
        ],
      }),
    ).toBe(false); // unsorted
    expect(bad({ evil: [{ t: 0, v: 0 }] })).toBe(false);
    expect(bad({ x: [{ t: 0, v: 'NaN' }] })).toBe(false);
    expect(bad({ x: [{ t: 0, v: 0, ease: 'bounce' }] })).toBe(false);
  });

  it('turns keys into FFmpeg expressions, numbers only', () => {
    expect(keyExpr([{ t: 0, v: 1 }], 't')).toBe('if(lt(t,(0)),(1),(1))');
    expect(
      keyExpr(
        [
          { t: 1, v: 0 },
          { t: 3, v: 2 },
        ],
        't',
      ),
    ).toBe('if(lt(t,(1)),(0),if(lt(t,(3)),(0)+(2)*((t-(1))/(2)),(2)))');
    const { p, id } = withClip();
    let q = setKey(setKey(p, id, 'x', 0, 0), id, 'x', 2, 0.5);
    q = setKey(setKey(q, id, 'scale', 0, 0.5), id, 'scale', 2, 1.5);
    q = setKey(setKey(q, id, 'rotation', 0, 0), id, 'rotation', 2, 180);
    q = setKey(setKey(q, id, 'opacity', 0, 0), id, 'opacity', 2, 1);
    q = {
      ...q,
      clips: q.clips.map((c) => ({
        ...c,
        keyframes: { ...c.keyframes, y: [{ t: 0, v: '1)evil' as unknown as number }] },
      })),
    };
    const f = buildRender(q, defaultExport(q), '/out.mp4').filter;
    expect(f).toContain("geq=r='r(X,Y)'");
    expect(f).toContain(':eval=frame');
    expect(f).toContain("ow='hypot(iw,ih)'");
    expect(f).toContain('c=black@0');
    expect(f).toContain("x='(W-w)/2+(if(lt((t-0)");
    expect(f).not.toContain('evil');
  });
});

describe.skipIf(!tools.ffmpeg || !tools.ffprobe)('video smoke (FFmpeg)', () => {
  it('imports a video, cuts it and exports a 5 s MP4', async () => {
    const src = join(dir, 'source.mp4');
    const gen = spawnSync(tools.ffmpeg!, [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=30:duration=8',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=8',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      src,
    ]);
    expect(gen.status, gen.stderr?.toString()).toBe(0);

    const jobs: VideoJob[] = [];
    const svc = new VideoService(appRoot, dir, (j) => jobs.push(j));
    const probed = await svc.probe(src);
    expect(probed.kind).toBe('video');
    expect(probed.duration).toBeGreaterThan(7.5);
    expect(probed.url).toMatch(/^zmedia:\/\/media\//);

    // Thumbnails and waveform for the timeline.
    expect(await svc.thumbnails(src, probed.duration, 8)).toMatch(/^zmedia:/);
    const wave = await svc.waveform(src);
    expect(wave.peaks.length).toBeGreaterThan(300);

    // The protocol serves byte ranges of allowed files only.
    const ranged = await svc.serve(new Request(probed.url, { headers: { range: 'bytes=0-99' } }));
    expect(ranged.status).toBe(206);
    expect((await ranged.arrayBuffer()).byteLength).toBe(100);
    expect((await svc.serve(new Request('zmedia://media/nope.mp4'))).status).toBe(403);

    // Edit: drop it on the timeline, cut out 2–3 s with ripple delete → 7 s; export 0–5 s.
    const { url: _u, ...item } = probed;
    let p: VideoProject = {
      ...newProject({ width: 640, height: 360, fps: 30, name: 'smoke' }),
      media: [item],
    };
    p = insertMedia(p, item).project;
    p = splitAt(p, 2).project;
    p = splitAt(p, 3).project;
    const middle = p.clips.find((c) => Math.abs(c.start - 2) < 1e-6)!;
    p = removeClips(p, new Set([middle.id]), true);
    expect(projectDuration(p)).toBeCloseTo(probed.duration - 1, 2);

    const out = join(dir, 'smoke.mp4');
    const job = svc.enqueue(
      p,
      { ...defaultExport(p), width: 640, height: 360, start: 0, end: 5, preset: 'veryfast' },
      out,
    );
    await new Promise<void>((resolve) => {
      const tick = setInterval(() => {
        const j = svc.list().find((x) => x.id === job.id)!;
        if (j.state !== 'queued' && j.state !== 'running') {
          clearInterval(tick);
          resolve();
        }
      }, 100);
    });
    const final = svc.list().find((x) => x.id === job.id)!;
    expect(final.state, final.error).toBe('done');
    expect(existsSync(out)).toBe(true);
    expect(jobs.some((j) => j.progress > 0 && j.progress < 1) || final.progress === 1).toBe(true);

    const check = await svc.probe(out);
    expect(check.duration).toBeGreaterThan(4.8);
    expect(check.duration).toBeLessThan(5.2);
    expect([check.width, check.height, check.hasAudio]).toEqual([640, 360, true]);
  }, 120_000);

  it('renders transform, speed and fades with real FFmpeg', async () => {
    const src = join(dir, 'fx.mp4');
    const gen = spawnSync(tools.ffmpeg!, [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=30:duration=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=6',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      src,
    ]);
    expect(gen.status, gen.stderr?.toString()).toBe(0);
    const svc = new VideoService(appRoot, dir, () => undefined);
    const { url: _u, ...item } = await svc.probe(src);
    let p: VideoProject = {
      ...newProject({ width: 320, height: 180, fps: 30, name: 'fx' }),
      media: [item],
    };
    const ins = insertMedia(p, item);
    p = setClipSpeed(ins.project, ins.clip!.id, 2); // 6 s of source → 3 s
    p = setTransform(p, ins.clip!.id, {
      scale: 0.6,
      rotation: 30,
      opacity: 0.8,
      flipH: true,
      x: 0.1,
    });
    p = setFades(p, ins.clip!.id, { fadeIn: 0.5, fadeOut: 0.5 });
    const out = join(dir, 'fx-out.mp4');
    const job = svc.enqueue(
      p,
      { ...defaultExport(p), width: 320, height: 180, preset: 'veryfast' },
      out,
    );
    await new Promise<void>((resolve) => {
      const tick = setInterval(() => {
        const j = svc.list().find((x) => x.id === job.id)!;
        if (j.state !== 'queued' && j.state !== 'running') {
          clearInterval(tick);
          resolve();
        }
      }, 100);
    });
    const final = svc.list().find((x) => x.id === job.id)!;
    expect(final.state, final.error).toBe('done');
    const check = await svc.probe(out);
    expect(check.duration).toBeGreaterThan(2.8);
    expect(check.duration).toBeLessThan(3.2);
    expect(check.hasAudio).toBe(true);
  }, 120_000);

  it('renders keyframed position, size, rotation and opacity with real FFmpeg', async () => {
    const src = join(dir, 'kf.mp4');
    const gen = spawnSync(tools.ffmpeg!, [
      ...['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi'],
      ...['-i', 'color=c=white:size=320x180:rate=30:duration=3'],
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src],
    ]);
    expect(gen.status, gen.stderr?.toString()).toBe(0);
    const svc = new VideoService(appRoot, dir, () => undefined);
    const { url: _u, ...item } = await svc.probe(src);
    let p: VideoProject = {
      ...newProject({ width: 320, height: 180, fps: 30, name: 'kf' }),
      media: [item],
    };
    const ins = insertMedia(p, item);
    const id = ins.clip!.id;
    p = ins.project;
    // A white box moves from the left to the right, grows, turns and fades in.
    p = setKey(setKey(p, id, 'x', 0, -0.3), id, 'x', 3, 0.3);
    p = setKey(setKey(p, id, 'scale', 0, 0.2), id, 'scale', 3, 0.4);
    p = setKey(setKey(p, id, 'rotation', 0, 0), id, 'rotation', 3, 90);
    p = setKey(setKey(p, id, 'opacity', 0, 0.5, 'ease'), id, 'opacity', 3, 1);
    const out = join(dir, 'kf-out.mp4');
    const job = svc.enqueue(
      p,
      { ...defaultExport(p), width: 320, height: 180, preset: 'veryfast' },
      out,
    );
    await new Promise<void>((resolve) => {
      const tick = setInterval(() => {
        const j = svc.list().find((x) => x.id === job.id)!;
        if (j.state !== 'queued' && j.state !== 'running') {
          clearInterval(tick);
          resolve();
        }
      }, 100);
    });
    const final = svc.list().find((x) => x.id === job.id)!;
    expect(final.state, final.error).toBe('done');
    // Centre and brightness of the box in a grey frame at time t.
    const look = (t: number) => {
      const r = spawnSync(
        tools.ffmpeg!,
        [
          ...['-v', 'error', '-ss', String(t), '-i', out, '-frames:v', '1'],
          ...['-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
        ],
        { maxBuffer: 1 << 24 },
      );
      const px = r.stdout;
      let n = 0;
      let sx = 0;
      let max = 0;
      for (let i = 0; i < px.length; i++)
        if (px[i]! > 40) {
          n++;
          sx += i % 320;
          max = Math.max(max, px[i]!);
        }
      return { n, cx: sx / n, max };
    };
    const a = look(0.1);
    const b = look(2.8);
    expect(a.cx).toBeLessThan(100); // 160 - 0.3 × 320 ≈ 64
    expect(b.cx).toBeGreaterThan(200); // ≈ 256
    expect(b.n).toBeGreaterThan(a.n * 2); // bigger
    expect(a.max).toBeLessThan(170); // half transparent over black
    expect(b.max).toBeGreaterThan(220);
  }, 120_000);
});
