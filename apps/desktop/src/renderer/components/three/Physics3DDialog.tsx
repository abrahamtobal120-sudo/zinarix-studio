/**
 * "Simular física": drops the scene's objects with Zinarix Física and bakes the motion into
 * keyframes (shared/scenePhysics.ts). One undoable step; the playhead goes back to the start
 * and plays so the user sees the fall right away.
 */
import { useState } from 'react';
import { defaultDynamic, bakePhysics } from '../../../shared/scenePhysics';
import { toast } from '../../store';
import { Button, Checkbox, Input, Modal, Select } from '../../ui';
import { commit, get3, set3 } from './store3d';
import { t3 } from './strings3d';

type Who = 'all' | 'selected';

function Range(p: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="s3-field">
      <span>{p.label}</span>
      <span className="s3-slider">
        <Input
          type="range"
          min={p.min}
          max={p.max}
          step={p.step}
          value={p.value}
          aria-label={p.label}
          onChange={(e) => p.onChange(Number(e.target.value))}
        />
        <output>{p.value.toFixed(2)}</output>
      </span>
    </label>
  );
}

export function Physics3DDialog() {
  const s = get3();
  const sel = s.scene.nodes.find((n) => n.id === s.selected && n.kind !== 'light');
  const [who, setWho] = useState<Who>(sel ? 'selected' : 'all');
  const [ground, setGround] = useState(true);
  const [bounce, setBounce] = useState(0.25);
  const [friction, setFriction] = useState(0.5);
  const [gravity, setGravity] = useState(9.81);
  const [start, setStart] = useState(Math.min(s.time, Math.max(0, s.scene.duration - 0.5)));
  const close = () => set3({ physOpen: false });

  const run = () => {
    const cur = get3();
    const ids = who === 'selected' && sel ? [sel.id] : defaultDynamic(cur.scene);
    if (!ids.length) return toast(t3('physNothing'));
    const r = bakePhysics(cur.scene, {
      ids,
      ground,
      start,
      restitution: bounce,
      friction,
      gravity,
    });
    if (!r.moved.length) return toast(t3('physStill'));
    commit(r.scene, t3('physEdit'));
    set3({ physOpen: false, time: start, playing: true });
    toast(
      r.settledAt !== null
        ? t3('physDone', { n: r.moved.length, s: r.settledAt.toFixed(1) })
        : t3('physMoving', { n: r.moved.length }),
    );
  };

  return (
    <Modal
      title={t3('physTitle')}
      backdropClassName="s3-modal-layer"
      className="s3-dialog"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t3('cancel')}</Button>
          <Button variant="primary" onClick={run}>
            {t3('physRun')}
          </Button>
        </>
      }
    >
      <p className="s3-hint">{t3('physIntro')}</p>
      <label className="s3-field">
        <span>{t3('physWho')}</span>
        <Select value={who} onChange={(e) => setWho(e.target.value as Who)}>
          <option value="all">{t3('physAll')}</option>
          {sel && <option value="selected">{t3('physSel', { name: sel.name })}</option>}
        </Select>
      </label>
      <Checkbox
        className="s3-check"
        label={t3('physGround')}
        checked={ground}
        onChange={(e) => setGround(e.target.checked)}
      />
      <Range
        label={t3('physBounce')}
        value={bounce}
        min={0}
        max={1}
        step={0.05}
        onChange={setBounce}
      />
      <Range
        label={t3('physFriction')}
        value={friction}
        min={0}
        max={1.5}
        step={0.05}
        onChange={setFriction}
      />
      <Range
        label={t3('physGravity')}
        value={gravity}
        min={0}
        max={30}
        step={0.1}
        onChange={setGravity}
      />
      <label className="s3-field">
        <span>{t3('physStart')}</span>
        <Input
          type="number"
          min={0}
          max={s.scene.duration}
          step={0.1}
          value={start}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) setStart(Math.min(Math.max(0, v), s.scene.duration));
          }}
        />
      </label>
      <p className="s3-hint">{t3('physHint')}</p>
    </Modal>
  );
}
