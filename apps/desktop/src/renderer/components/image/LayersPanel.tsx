import { useRef } from 'react';
import { BLEND_MODES, type BlendMode } from '../../../shared/paint';
import { MAX_PHOTO_LAYERS, type PhotoBase, type PhotoLayer } from '../../../shared/imageEdit';
import { Button, IconButton, Input, Select } from '../../ui';
import { Icon } from '../Icon';
import { ti, type KeyImg } from './imageStrings';

/**
 * Fase 1D: the layers of the photo editor, top first. The photo is the last row ("Foto"); a
 * layer row selects it, and its settings (name, opacity, blend, size) show under the list.
 */
export function LayersPanel({
  layers,
  base,
  selected,
  disabled,
  onSelect,
  onChange,
  onBase,
  onMove,
  onDuplicate,
  onDelete,
  onFit,
  onAddFiles,
}: {
  layers: PhotoLayer[];
  base: PhotoBase;
  selected: string | null;
  disabled: boolean;
  onSelect: (id: string | null) => void;
  /** A change of one layer; `key` merges a slider drag into one undo step. */
  onChange: (id: string, patch: Partial<PhotoLayer>, key?: string) => void;
  onBase: (patch: Partial<PhotoBase>, key?: string) => void;
  onMove: (id: string, dir: 1 | -1) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onFit: (id: string) => void;
  onAddFiles: (files: File[]) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const sel = layers.find((l) => l.id === selected) ?? null;
  // Top first, like every layers panel.
  const rows = [...layers].reverse();
  return (
    <section className="ie-layers">
      <h4>{ti('layers')}</h4>
      {/* Rows of a list: the eye and a toggle button to choose the layer side by side (an option
          of a listbox may not hold a button; axe nested-interactive), both reachable with Tab. */}
      <ul className="ie-layer-list" aria-label={ti('layers')}>
        {rows.map((l) => (
          <li
            key={l.id}
            className={`ie-layer${l.id === selected ? ' on' : ''}${l.visible ? '' : ' hidden'}`}
            onClick={() => onSelect(l.id)}
          >
            <IconButton
              size="sm"
              variant="ghost"
              icon={<Icon name={l.visible ? 'eye' : 'eyeOff'} size={14} />}
              aria-label={ti('layerVisible', { name: l.name })}
              aria-pressed={l.visible}
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                onChange(l.id, { visible: !l.visible });
              }}
            />
            <button
              type="button"
              className="ie-layer-pick"
              aria-pressed={l.id === selected}
              onClick={(e) => {
                e.stopPropagation();
                onSelect(l.id);
              }}
            >
              <span className="ie-layer-name">{l.name}</span>
            </button>
            {l.opacity < 1 && <span className="viewer-dim">{Math.round(l.opacity * 100)}%</span>}
          </li>
        ))}
        <li
          className={`ie-layer base${selected === null ? ' on' : ''}${base.visible ? '' : ' hidden'}`}
          onClick={() => onSelect(null)}
        >
          <IconButton
            size="sm"
            variant="ghost"
            icon={<Icon name={base.visible ? 'eye' : 'eyeOff'} size={14} />}
            aria-label={ti('layerVisible', { name: ti('layerBase') })}
            aria-pressed={base.visible}
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              onBase({ visible: !base.visible });
            }}
          />
          <button
            type="button"
            className="ie-layer-pick"
            aria-pressed={selected === null}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(null);
            }}
          >
            <span className="ie-layer-name">{ti('layerBase')}</span>
          </button>
          {base.opacity < 1 && (
            <span className="viewer-dim">{Math.round(base.opacity * 100)}%</span>
          )}
        </li>
      </ul>
      <div className="ie-row ie-wrap">
        <Button
          size="sm"
          title={ti('layerAddHint')}
          disabled={disabled || layers.length >= MAX_PHOTO_LAYERS}
          start={<Icon name="plus" size={14} />}
          onClick={() => file.current?.click()}
        >
          {ti('layerAdd')}
        </Button>
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
          multiple
          hidden
          onChange={(e) => {
            const list = [...(e.target.files ?? [])];
            e.target.value = '';
            if (list.length) onAddFiles(list);
          }}
        />
      </div>
      {sel ? (
        <div className="ie-layer-props">
          <div className="ie-row">
            <Input
              aria-label={ti('layerName')}
              value={sel.name}
              maxLength={60}
              disabled={disabled}
              onChange={(e) => onChange(sel.id, { name: e.target.value }, `name:${sel.id}`)}
            />
          </div>
          <label className="ie-slider">
            <span className="ie-slider-name">{ti('layerOpacity')}</span>
            <span className="ie-slider-val">{Math.round(sel.opacity * 100)}%</span>
            <Input
              type="range"
              min={0}
              max={100}
              value={Math.round(sel.opacity * 100)}
              disabled={disabled}
              onChange={(e) =>
                onChange(sel.id, { opacity: Number(e.target.value) / 100 }, `op:${sel.id}`)
              }
            />
          </label>
          <div className="ie-row">
            <span className="viewer-dim">{ti('layerBlend')}</span>
            <Select
              aria-label={ti('layerBlend')}
              value={sel.blend}
              disabled={disabled}
              onChange={(e) => onChange(sel.id, { blend: e.target.value as BlendMode })}
              options={BLEND_MODES.map((b) => ({ value: b, label: ti(`blend_${b}` as KeyImg) }))}
            />
          </div>
          <div className="ie-row ie-wrap">
            <IconButton
              size="sm"
              variant="secondary"
              icon="↑"
              aria-label={ti('layerUp')}
              disabled={disabled || layers[layers.length - 1]?.id === sel.id}
              onClick={() => onMove(sel.id, 1)}
            />
            <IconButton
              size="sm"
              variant="secondary"
              icon="↓"
              aria-label={ti('layerDown')}
              disabled={disabled || layers[0]?.id === sel.id}
              onClick={() => onMove(sel.id, -1)}
            />
            <Button
              size="sm"
              disabled={disabled || layers.length >= MAX_PHOTO_LAYERS}
              onClick={() => onDuplicate(sel.id)}
            >
              {ti('layerDup')}
            </Button>
            <Button size="sm" disabled={disabled} onClick={() => onFit(sel.id)}>
              {ti('layerFit')}
            </Button>
            <Button size="sm" variant="danger" disabled={disabled} onClick={() => onDelete(sel.id)}>
              {ti('layerDel')}
            </Button>
          </div>
          <p className="ie-hint">{ti('layerMoveHint')}</p>
        </div>
      ) : (
        <label className="ie-slider">
          <span className="ie-slider-name">{ti('layerOpacity')}</span>
          <span className="ie-slider-val">{Math.round(base.opacity * 100)}%</span>
          <Input
            type="range"
            min={0}
            max={100}
            value={Math.round(base.opacity * 100)}
            disabled={disabled}
            onChange={(e) => onBase({ opacity: Number(e.target.value) / 100 }, 'op:base')}
          />
        </label>
      )}
    </section>
  );
}
