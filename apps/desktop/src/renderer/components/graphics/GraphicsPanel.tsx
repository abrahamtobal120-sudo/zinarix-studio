import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api, openFile, toast, useStore } from '../../store';
import { askAgent } from '../Chat';
import { errText } from '../../errText';
import { t as ti } from '../../i18n';
import { Button, Field, IconButton, Input, PanelState, SegmentedControl, Textarea } from '../../ui';
import { PALETTES, TEMPLATES, buildTemplate, slugify, uniqueName } from '../../../shared/graphics';
import { newPaintFile } from '../paint/PaintView';
import { isEn, tg } from './graphicsStrings';
import { Icon } from '../Icon';
import './graphics.css';

/**
 * Fase 3C (plan de funciones): the graphics studio side panel — Canva-style templates
 * (posts, stories, thumbnails, cards, logos, posters, slides), a new paint canvas, "create
 * with AI" and the designs already in the project.
 */

const DIR = 'disenos';
const PAINT_SIZES: [number, number][] = [
  [1920, 1080],
  [1080, 1080],
  [1080, 1920],
  [2480, 3508],
];

async function freePath(base: string, ext: string): Promise<string> {
  // A failed listing throws: guessing a free name without it could overwrite a design.
  const files = new Set(await api().workspace.listFiles());
  return `${DIR}/${uniqueName(base, ext, (n) => files.has(`${DIR}/${n}`))}`;
}

async function ensureDir(): Promise<void> {
  await api()
    .workspace.createDir(DIR)
    .catch(() => undefined);
}

export function GraphicsPanel() {
  const workspace = useStore((s) => s.workspace);
  const en = isEn();
  const [tpl, setTpl] = useState(TEMPLATES[0]!.id);
  const [pal, setPal] = useState(PALETTES[0]!.id);
  const t = TEMPLATES.find((x) => x.id === tpl)!;
  const [title, setTitle] = useState('');
  const [sub, setSub] = useState('');
  const [w, setW] = useState(t.width);
  const [h, setH] = useState(t.height);
  const [paintSize, setPaintSize] = useState(0);
  const [aiText, setAiText] = useState('');
  const [busy, setBusy] = useState<null | 'tpl' | 'ai' | 'paint'>(null);
  const [mine, setMine] = useState<string[] | null>(null);
  const aiHintId = useId();
  const [mineError, setMineError] = useState<string | null>(null);

  useEffect(() => {
    setW(t.width);
    setH(t.height);
    setTitle('');
    setSub('');
  }, [t]);

  // Only the newest listing counts: an older, slower one must not overwrite it.
  const listSeq = useRef(0);
  const refresh = useCallback(() => {
    const seq = ++listSeq.current;
    if (!workspace) return setMine([]);
    setMineError(null);
    void api()
      .workspace.listFiles()
      .then((fs) => {
        if (seq !== listSeq.current) return;
        setMine(
          fs
            .filter(
              (f) =>
                /\.(svg|zdraw)$/i.test(f) && !/(^|\/)(node_modules|dist|build|\.git)\//.test(f),
            )
            .slice(0, 300),
        );
        setMineError(null);
      })
      .catch((e) => {
        if (seq !== listSeq.current) return;
        // A failed listing is an error, not "no files".
        setMine(null);
        setMineError(errText(e));
      });
  }, [workspace]);
  useEffect(refresh, [refresh]);

  const thumbs = useMemo(
    () =>
      Object.fromEntries(
        TEMPLATES.map((x) => [
          x.id,
          `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildTemplate({ template: x.id, palette: pal, lang: en ? 'en' : 'es' }))}`,
        ]),
      ),
    [pal, en],
  );

  const create = async () => {
    if (!workspace) return toast(tg('noFolder'));
    setBusy('tpl');
    try {
      const svg = buildTemplate({
        template: tpl,
        palette: pal,
        lang: en ? 'en' : 'es',
        title: title.trim() ? title.replace(/\\n/g, '\n') : undefined,
        subtitle: sub.trim() ? sub : undefined,
        width: w,
        height: h,
      });
      await ensureDir();
      const p = await freePath(slugify(title.trim() || (en ? t.name.en : t.name.es)), 'svg');
      await api().workspace.writeFile(p, svg);
      await openFile(p);
      toast(tg('created', { name: p }));
      refresh();
    } catch (e) {
      toast(tg('createFailed', { err: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const createPaint = async () => {
    if (!workspace) return toast(tg('noFolder'));
    setBusy('paint');
    try {
      const [pw, ph] = PAINT_SIZES[paintSize]!;
      const text = await newPaintFile(pw, ph, {
        base: tg('baseLayer'),
        layer: tg('layerName', { n: 1 }),
      });
      await ensureDir();
      const p = await freePath(en ? 'drawing' : 'dibujo', 'zdraw');
      await api().workspace.writeFile(p, text);
      await openFile(p);
      refresh();
    } catch (e) {
      toast(tg('createFailed', { err: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const createAi = async () => {
    const want = aiText.trim();
    if (!want) return toast(tg('aiNeedText'));
    if (!workspace) return toast(tg('noFolder'));
    setBusy('ai');
    try {
      // A blank page of the chosen size, open in the editor; the agent draws into it.
      await ensureDir();
      const p = await freePath(slugify(want.split(/\s+/).slice(0, 5).join(' ')), 'svg');
      await api().workspace.writeFile(
        p,
        buildTemplate({ template: 'blank', width: w, height: h }).replace(/<rect[^>]*\/>\n?/, ''),
      );
      await openFile(p);
      askAgent(
        `Diseña esto como un SVG editable en el archivo ${p} (ya existe, ${w} × ${h} px, abierto en el editor de diseño; reemplaza su contenido): ${want}\n\n` +
          'Hazlo editable: width, height y viewBox de ese tamaño; texto como <text> con fuentes del sistema; cada parte en <g data-name="…"> con un nombre claro; degradados en <defs>; sin scripts ni imágenes de internet. ' +
          'Después míralo con svg_render y corrige lo que se vea mal (textos cortados, colores sin contraste, cosas fuera de la página). Al final dime qué hiciste.',
      );
      setAiText('');
      refresh();
    } catch (e) {
      toast(tg('createFailed', { err: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const palName = (p: (typeof PALETTES)[number]) => (en ? p.name.en : p.name.es);
  const curPal = PALETTES.find((p) => p.id === pal) ?? PALETTES[0]!;

  return (
    <div className="gp">
      <div className="sidebar-title">
        <span className="panel-title">{tg('title')}</span>
      </div>
      <div className="gp-body">
        <p className="gp-hint">{tg('desc')}</p>
        {!workspace && (
          <PanelState
            kind="empty"
            icon={<Icon name="folder" size={22} />}
            title={tg('noFolder')}
            action={
              <Button size="sm" onClick={() => void api().workspace.openDialog()}>
                {tg('openFolder')}
              </Button>
            }
          />
        )}

        <h4>{tg('newDesign')}</h4>
        <div className="gp-palettes" role="group" aria-label={tg('palette')}>
          {PALETTES.map((p) => (
            <IconButton
              key={p.id}
              className="gp-pal"
              aria-label={tg('paletteOf', { name: palName(p) })}
              pressed={pal === p.id}
              onClick={() => setPal(p.id)}
              style={{ background: `linear-gradient(135deg, ${p.bg1}, ${p.bg2})` }}
              icon={<span className="gp-pal-dot" style={{ background: p.accent }} />}
            />
          ))}
        </div>
        <div className="gp-grid" role="group" aria-label={tg('templates')}>
          {TEMPLATES.map((x) => (
            <Button
              key={x.id}
              variant="ghost"
              className="gp-tpl"
              pressed={tpl === x.id}
              onClick={() => setTpl(x.id)}
            >
              <span className="gp-thumb">
                <img
                  src={thumbs[x.id]}
                  alt={tg('thumbAlt', { pal: palName(curPal) })}
                  draggable={false}
                />
              </span>
              <span className="gp-tpl-name">{en ? x.name.en : x.name.es}</span>
              <span className="gp-tpl-size">
                {x.width} × {x.height}
              </span>
            </Button>
          ))}
        </div>
        {tpl !== 'blank' && (
          <>
            <Field label={tg('textTitle')} className="gp-field">
              <Input
                value={title}
                placeholder={(en ? t.text.en : t.text.es).title.replace(/\n/g, ' ')}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label={tg('textSub')} className="gp-field">
              <Input
                value={sub}
                placeholder={(en ? t.text.en : t.text.es).subtitle.replace(/\n/g, ' ')}
                onChange={(e) => setSub(e.target.value)}
              />
            </Field>
          </>
        )}
        <div className="gp-row" role="group" aria-label={tg('customSize')}>
          <span className="gp-dim" aria-hidden="true">
            {tg('customSize')}
          </span>
          <Input
            className="gp-num"
            type="number"
            min={16}
            max={10000}
            value={w}
            aria-label={tg('widthPx')}
            onChange={(e) => setW(Number(e.target.value) || t.width)}
          />
          <span aria-hidden="true">×</span>
          <Input
            className="gp-num"
            type="number"
            min={16}
            max={10000}
            value={h}
            aria-label={tg('heightPx')}
            onChange={(e) => setH(Number(e.target.value) || t.height)}
          />
        </div>
        <Button
          variant="primary"
          className="gp-go"
          disabled={busy !== null || !workspace}
          loading={busy === 'tpl'}
          onClick={() => void create()}
        >
          {tg('create')}
        </Button>

        <h4>{tg('aiTitle')}</h4>
        <p className="gp-hint" id={aiHintId}>
          {tg('aiHint')}
        </p>
        <Textarea
          className="gp-ai"
          rows={3}
          value={aiText}
          aria-label={tg('aiLabel')}
          aria-describedby={aiHintId}
          placeholder={tg('aiPlaceholder')}
          onChange={(e) => setAiText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void createAi();
          }}
        />
        <p className="gp-hint">
          {en ? t.name.en : t.name.es} · {w} × {h} px
        </p>
        <Button
          variant="primary"
          className="gp-go"
          disabled={busy !== null || !workspace}
          loading={busy === 'ai'}
          start={<Icon name="message" size={14} />}
          onClick={() => void createAi()}
        >
          {tg('aiGo')}
        </Button>

        <h4>{tg('newPaint')}</h4>
        <p className="gp-hint">{tg('paintHint')}</p>
        <SegmentedControl
          className="gp-sizes"
          size="sm"
          label={tg('canvasSize')}
          value={String(paintSize)}
          onValueChange={(v) => setPaintSize(Number(v))}
          options={PAINT_SIZES.map(([pw, ph], i) => ({ value: String(i), label: `${pw} × ${ph}` }))}
        />
        <Button
          variant="primary"
          className="gp-go"
          disabled={busy !== null || !workspace}
          loading={busy === 'paint'}
          start={<Icon name="brush" size={14} />}
          onClick={() => void createPaint()}
        >
          {tg('paintCreate')}
        </Button>

        {workspace && (
          <>
            <h4 className="gp-h-row">
              {tg('mine')}
              <IconButton
                size="sm"
                aria-label={tg('refresh')}
                icon={<Icon name="refresh" size={13} />}
                onClick={refresh}
              />
            </h4>
            {mineError !== null ? (
              <PanelState
                kind="error"
                message={ti('panelLoadFailed')}
                detail={mineError}
                onRetry={refresh}
              />
            ) : mine === null ? (
              <PanelState kind="loading" rows={2} label={tg('loadingDesigns')} />
            ) : mine.length === 0 ? (
              <PanelState
                kind="empty"
                icon={<Icon name="palette" size={22} />}
                title={tg('none')}
                hint={tg('noneHint')}
              />
            ) : (
              <ul className="gp-list">
                {mine.map((f) => (
                  <li key={f}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gp-file"
                      title={f}
                      start={<Icon name={/\.zdraw$/i.test(f) ? 'brush' : 'image'} size={14} />}
                      onClick={() => void openFile(f)}
                    >
                      <span className="gp-file-name">{f}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
