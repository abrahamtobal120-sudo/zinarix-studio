import { useEffect, useMemo, useState } from 'react';
import { formatEstimate, type GenModelView } from '../../../shared/mediaGen';
import { api } from '../../store';
import { Button, Field, Input, ProgressBar, Select } from '../../ui';
import { Icon } from '../Icon';
import { ti } from './imageStrings';

const key = (m: GenModelView) => `${m.provider}/${m.id}`;

/**
 * Fase 1C: "Editar con IA" — a description, an optional zone painted with the brush, and a
 * connected image model that edits; plus "Generar imagen", whose result becomes a new layer.
 * Both cost money on the user's account: the editor asks with the estimated cost first.
 */
export function AiPanel({
  disabled,
  brushOn,
  onBrush,
  brushSize,
  onBrushSize,
  erase,
  onErase,
  hasZone,
  onClearZone,
  busy,
  onEdit,
  onGenerate,
  onCancel,
}: {
  disabled: boolean;
  brushOn: boolean;
  onBrush: (on: boolean) => void;
  brushSize: number;
  onBrushSize: (n: number) => void;
  erase: boolean;
  onErase: (on: boolean) => void;
  hasZone: boolean;
  onClearZone: () => void;
  /** What runs now ('edit' / 'gen'), for the progress line. */
  busy: 'edit' | 'gen' | null;
  onEdit: (model: GenModelView, prompt: string, cost: string) => void;
  onGenerate: (model: GenModelView, prompt: string, cost: string) => void;
  onCancel: () => void;
}) {
  const [models, setModels] = useState<GenModelView[]>([]);
  const [editModel, setEditModel] = useState('');
  const [genModel, setGenModel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [genPrompt, setGenPrompt] = useState('');
  const [cost, setCost] = useState('');
  const [genCost, setGenCost] = useState('');
  useEffect(() => {
    void api()
      .media.models()
      .then((all) => setModels(all.filter((m) => m.kind === 'image' && m.connected)))
      .catch(() => setModels([]));
  }, []);
  const editors = useMemo(() => models.filter((m) => m.edit), [models]);
  // The default: one that takes a mask (the zone is sent as is), else any that edits.
  useEffect(() => {
    if (!editors.find((m) => key(m) === editModel))
      setEditModel(
        editors.find((m) => m.mask && m.priced)
          ? key(editors.find((m) => m.mask && m.priced)!)
          : editors[0]
            ? key(editors[0])
            : '',
      );
    if (!models.find((m) => key(m) === genModel)) setGenModel(models[0] ? key(models[0]) : '');
  }, [editors, models, editModel, genModel]);
  const em = editors.find((m) => key(m) === editModel);
  const gm = models.find((m) => key(m) === genModel);
  useEffect(() => {
    if (!em) return setCost('');
    void api()
      .media.estimate({ kind: 'image', provider: em.provider, model: em.id, prompt: prompt || '.' })
      .then((e) => setCost(formatEstimate(e)))
      .catch(() => setCost(''));
  }, [em, prompt]);
  useEffect(() => {
    if (!gm) return setGenCost('');
    void api()
      .media.estimate({
        kind: 'image',
        provider: gm.provider,
        model: gm.id,
        prompt: genPrompt || '.',
      })
      .then((e) => setGenCost(formatEstimate(e)))
      .catch(() => setGenCost(''));
  }, [gm, genPrompt]);

  const option = (m: GenModelView) => ({ value: key(m), label: `${m.providerName} · ${m.label}` });
  return (
    <section className="ie-ai">
      <h4>{ti('ai')}</h4>
      {!editors.length ? (
        <p className="ie-hint">{ti('aiNoModel')}</p>
      ) : (
        <>
          <Field label={ti('aiPrompt')}>
            <Input
              value={prompt}
              placeholder={ti('aiPromptPh')}
              maxLength={2000}
              disabled={disabled || !!busy}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Field>
          <div className="ie-row">
            <Select
              aria-label={ti('aiModel')}
              value={editModel}
              disabled={disabled || !!busy}
              onChange={(e) => setEditModel(e.target.value)}
              options={editors.map(option)}
            />
          </div>
          <div className="ie-row ie-wrap">
            <Button
              size="sm"
              variant={brushOn ? 'primary' : 'secondary'}
              pressed={brushOn}
              title={ti('aiBrushHint')}
              disabled={disabled || !!busy}
              start={<Icon name="brush" size={14} />}
              onClick={() => onBrush(!brushOn)}
            >
              {brushOn ? ti('aiBrushDone') : ti('aiBrush')}
            </Button>
            {brushOn && (
              <Button
                size="sm"
                variant={erase ? 'primary' : 'secondary'}
                pressed={erase}
                onClick={() => onErase(!erase)}
              >
                {ti('aiErase')}
              </Button>
            )}
            {hasZone && (
              <Button size="sm" disabled={!!busy} onClick={onClearZone}>
                {ti('aiClear')}
              </Button>
            )}
          </div>
          {brushOn && (
            <label className="ie-slider">
              <span className="ie-slider-name">{ti('aiBrushSize')}</span>
              <span className="ie-slider-val">{brushSize}</span>
              <Input
                type="range"
                min={4}
                max={160}
                value={brushSize}
                onChange={(e) => onBrushSize(Number(e.target.value))}
              />
            </label>
          )}
          <p className="ie-hint">{hasZone ? ti('aiZone') : ti('aiWhole')}</p>
          {cost && <p className="ie-hint">{ti('aiCost', { cost })}</p>}
          <div className="ie-row ie-wrap">
            <Button
              size="sm"
              variant="primary"
              disabled={disabled || !!busy || !prompt.trim() || !em}
              loading={busy === 'edit'}
              start={<Icon name="sparkle" size={14} />}
              onClick={() => em && onEdit(em, prompt.trim(), cost)}
            >
              {ti('aiRun')}
            </Button>
          </div>
        </>
      )}
      <h4>{ti('gen')}</h4>
      {!models.length ? (
        <p className="ie-hint">{ti('genModelNone')}</p>
      ) : (
        <>
          <Input
            aria-label={ti('gen')}
            value={genPrompt}
            placeholder={ti('genPh')}
            maxLength={2000}
            disabled={disabled || !!busy}
            onChange={(e) => setGenPrompt(e.target.value)}
          />
          <div className="ie-row">
            <Select
              aria-label={ti('aiModel')}
              value={genModel}
              disabled={disabled || !!busy}
              onChange={(e) => setGenModel(e.target.value)}
              options={models.map(option)}
            />
          </div>
          {genCost && <p className="ie-hint">{ti('aiCost', { cost: genCost })}</p>}
          <div className="ie-row ie-wrap">
            <Button
              size="sm"
              disabled={disabled || !!busy || !genPrompt.trim() || !gm}
              loading={busy === 'gen'}
              start={<Icon name="image" size={14} />}
              onClick={() => gm && onGenerate(gm, genPrompt.trim(), genCost)}
            >
              {ti('genRun')}
            </Button>
          </div>
        </>
      )}
      {busy && (
        <div className="ie-row ie-wrap">
          <ProgressBar className="ie-progress" value={null} label={ti('aiWorking')} />
          <span className="viewer-dim">{ti('aiWorking')}</span>
          <Button size="sm" onClick={onCancel}>
            {ti('cancel')}
          </Button>
        </div>
      )}
    </section>
  );
}
