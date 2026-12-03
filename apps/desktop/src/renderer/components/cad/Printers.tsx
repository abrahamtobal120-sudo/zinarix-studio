import { useCallback, useEffect, useState } from 'react';
import { api, toast } from '../../store';
import { errText } from '../../errText';
import { confirmDialog } from '../../confirm';
import { lang } from '../../i18n';
import { Icon } from '../Icon';
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  PanelState,
  ProgressBar,
  Select,
} from '../../ui';
import { formatDuration } from '../../../shared/gcode';
import {
  printerAccepts,
  type PrinterConfig,
  type PrinterKind,
  type PrinterStatus,
} from '../../../shared/slicer';
import { tc } from './cadStrings';

type Saved = PrinterConfig & { hasKey: boolean };
const POLL_MS = 5000;
const LAST_KEY = 'zs.printer.last';
const KIND_LABEL: Record<PrinterKind, string> = {
  octoprint: 'OctoPrint',
  moonraker: 'Klipper',
  bambu: 'Bambu Lab',
};

/** Saved printers, refreshed when one is added or removed anywhere in the window. */
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

interface PrinterList {
  list: Saved[];
  /** Still reading the saved printers for the first time. */
  loading: boolean;
  /** Reading them failed: never shown as "no printers". */
  error: string | null;
}

function usePrinters(): [PrinterList, () => Promise<void>] {
  const [st, setSt] = useState<PrinterList>({ list: [], loading: true, error: null });
  const load = useCallback(async () => {
    try {
      const list = await api().printers.list();
      setSt({ list, loading: false, error: null });
    } catch (e) {
      setSt({ list: [], loading: false, error: errText(e) });
    }
  }, []);
  useEffect(() => {
    void load();
    const l = () => void load();
    listeners.add(l);
    return () => void listeners.delete(l);
  }, [load]);
  return [st, load];
}

/** Live status of one printer while it is on screen. */
function useStatus(id: string | null): [PrinterStatus | null, () => void] {
  const [st, setSt] = useState<PrinterStatus | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id) return setSt(null);
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const s = await api()
        .printers.status(id)
        .catch(
          (e: unknown) =>
            ({
              online: false,
              state: 'offline',
              printing: false,
              paused: false,
              error: errText(e),
            }) as PrinterStatus,
        );
      if (!alive) return;
      setSt(s);
      // Only while the window is visible: no traffic to the printer from a hidden app.
      const next = () => {
        if (!alive) return;
        if (document.hidden) timer = setTimeout(next, POLL_MS);
        else void poll();
      };
      timer = setTimeout(next, POLL_MS);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, tick]);
  return [st, () => setTick((n) => n + 1)];
}

function statusText(st: PrinterStatus | null): {
  text: string;
  kind: 'ok' | 'warn' | 'bad' | 'busy';
} {
  if (!st) return { text: tc('checking'), kind: 'warn' };
  if (!st.online)
    return { text: st.error ? `${tc('offline')}: ${st.error}` : tc('offline'), kind: 'bad' };
  if (st.paused) return { text: tc('paused'), kind: 'warn' };
  if (st.printing) {
    const pct = st.progress !== undefined ? Math.round(st.progress * 100) : 0;
    const left =
      st.timeLeftS !== undefined
        ? ` · ${tc('timeLeft', { t: formatDuration(st.timeLeftS, lang === 'en' ? 'en' : 'es') })}`
        : '';
    return { text: `${tc('printingPct', { p: pct })}${left}`, kind: 'busy' };
  }
  return { text: `${tc('idle')} (${st.state})`, kind: 'ok' };
}

const temps = (st: PrinterStatus | null) =>
  st?.nozzle || st?.bed
    ? tc('tempsVal', {
        n: st.nozzle ? `${st.nozzle.actual.toFixed(0)}/${st.nozzle.target.toFixed(0)}` : '?',
        b: st.bed ? `${st.bed.actual.toFixed(0)}/${st.bed.target.toFixed(0)}` : '?',
      })
    : '';

function PrinterRow({ p, onEdit }: { p: Saved; onEdit: () => void }) {
  const [st, refresh] = useStatus(p.id);
  const s = statusText(st);
  const act = async (a: 'pause' | 'resume' | 'cancel') => {
    if (
      a === 'cancel' &&
      !(await confirmDialog(tc('cancelConfirm', { name: p.name }), { danger: true }))
    )
      return;
    try {
      await api().printers.control(p.id, a);
      refresh();
    } catch (e) {
      toast(errText(e));
    }
  };
  return (
    <li className="cad-printer">
      <div className="cad-printer-head">
        <span className={`cad-dot ${s.kind}`} aria-hidden />
        <strong>{p.name}</strong>
        <span className="cad-hint">{KIND_LABEL[p.kind]}</span>
        <span className="cad-grow" />
        <IconButton
          size="sm"
          aria-label={tc('editPrinter')}
          icon={<Icon name="edit" />}
          onClick={onEdit}
        />
      </div>
      <div className="cad-printer-state" aria-live="polite">
        {s.text}
        {st?.file && (st.printing || st.paused) ? ` · ${st.file}` : ''}
      </div>
      {st?.printing && st.progress !== undefined && (
        <ProgressBar size="sm" value={st.progress} label={tc('printProgress')} />
      )}
      {temps(st) && <div className="cad-hint">{temps(st)}</div>}
      {(st?.printing || st?.paused) && (
        <div className="cad-row-btns">
          {st.paused ? (
            <Button size="sm" start={<Icon name="play" />} onClick={() => void act('resume')}>
              {tc('resume')}
            </Button>
          ) : (
            <Button size="sm" start={<Icon name="pause" />} onClick={() => void act('pause')}>
              {tc('pause')}
            </Button>
          )}
          <Button
            variant="danger"
            size="sm"
            start={<Icon name="stop" />}
            onClick={() => void act('cancel')}
          >
            {tc('cancelPrint')}
          </Button>
        </div>
      )}
    </li>
  );
}

function PrinterForm({ p, onDone }: { p: Saved | null; onDone: () => void }) {
  const [name, setName] = useState(p?.name ?? '');
  const [kind, setKind] = useState<PrinterKind>(p?.kind ?? 'octoprint');
  const [url, setUrl] = useState(p?.url ?? '');
  const [serial, setSerial] = useState(p?.serial ?? '');
  const [key, setKey] = useState('');
  const bambu = kind === 'bambu';
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = () => ({
    ...(p ? { id: p.id } : {}),
    name,
    kind,
    url,
    ...(bambu ? { serial } : {}),
    ...(key.trim() ? { key } : {}),
  });

  const test = async () => {
    setBusy(true);
    setMsg({ ok: true, text: tc('testing') });
    try {
      setMsg({ ok: true, text: tc('testOk', { v: await api().printers.test(input()) }) });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      await api().printers.save(input());
      changed();
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!p || !(await confirmDialog(tc('removeConfirm', { name: p.name }), { danger: true })))
      return;
    await api()
      .printers.remove(p.id)
      .catch((e: unknown) => toast(errText(e)));
    changed();
    onDone();
  };
  return (
    <form
      className="cad-printer-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label={tc('pKind')} className="cad-field">
        <Select
          value={kind}
          onChange={(e) => setKind(e.target.value as PrinterKind)}
          options={[
            { value: 'octoprint', label: 'OctoPrint' },
            { value: 'moonraker', label: 'Klipper (Moonraker: Mainsail / Fluidd)' },
            { value: 'bambu', label: 'Bambu Lab (LAN: X1, P1, A1…)' },
          ]}
        />
      </Field>
      <Field label={tc('pName')} className="cad-field">
        <Input
          value={name}
          maxLength={60}
          placeholder="Ender 3"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label={bambu ? tc('pIp') : tc('pUrl')} className="cad-field">
        <Input
          value={url}
          required
          placeholder={
            bambu
              ? '192.168.1.50'
              : kind === 'octoprint'
                ? 'http://octopi.local'
                : 'http://192.168.1.50:7125'
          }
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>
      {bambu && (
        <Field label={tc('pSerial')} className="cad-field">
          <Input
            value={serial}
            required
            maxLength={20}
            placeholder="01P00A000000000"
            onChange={(e) => setSerial(e.target.value.toUpperCase())}
          />
        </Field>
      )}
      <Field label={bambu ? tc('pCode') : tc('pKey')} className="cad-field">
        <Input
          type="password"
          autoComplete="off"
          value={key}
          placeholder={p?.hasKey ? tc('pKeySaved') : ''}
          onChange={(e) => setKey(e.target.value)}
        />
      </Field>
      <p className="cad-hint">
        {bambu ? tc('pHintBambu') : kind === 'octoprint' ? tc('pKeyHintOcto') : tc('pKeyHintMoon')}
      </p>
      {msg && (
        <p className={`cad-print-line ${msg.ok ? 'note' : 'bad'}`} role="status">
          {msg.text}
        </p>
      )}
      <div className="cad-row-btns">
        <Button size="sm" disabled={busy || !url.trim()} onClick={() => void test()}>
          {tc('test')}
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={busy || !url.trim()}>
          {tc('save')}
        </Button>
        <Button size="sm" onClick={onDone}>
          {tc('cancelForm')}
        </Button>
        {p && (
          <Button
            variant="danger"
            size="sm"
            start={<Icon name="trash" />}
            onClick={() => void remove()}
          >
            {tc('removePrinter')}
          </Button>
        )}
      </div>
    </form>
  );
}

/** Fase 7 (mejora): the printers card of the CAD panel. */
export function PrintersBox() {
  const [{ list, loading, error }, reload] = usePrinters();
  const [editing, setEditing] = useState<Saved | 'new' | null>(null);
  return (
    <section className="cad-card">
      <h3 className="cad-h">{tc('printers')}</h3>
      {error !== null ? (
        <PanelState
          kind="error"
          message={tc('printersFail')}
          detail={error}
          onRetry={() => void reload()}
        />
      ) : loading ? (
        <PanelState kind="loading" rows={1} label={tc('checking')} />
      ) : (
        list.length === 0 && !editing && <p className="cad-hint">{tc('noPrinters')}</p>
      )}
      {list.length > 0 && (
        <ul className="cad-printers">
          {list.map((p) =>
            editing !== 'new' && editing?.id === p.id ? (
              <li key={p.id}>
                <PrinterForm p={p} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <PrinterRow key={p.id} p={p} onEdit={() => setEditing(p)} />
            ),
          )}
        </ul>
      )}
      {editing === 'new' ? (
        <PrinterForm p={null} onDone={() => setEditing(null)} />
      ) : (
        <Button size="sm" start={<Icon name="plus" />} onClick={() => setEditing('new')}>
          {tc('addPrinter')}
        </Button>
      )}
    </section>
  );
}

/** Send a G-code of the project to one of the printers (in the G-code viewer). */
export function SendBox({ path }: { path: string }) {
  const [{ list: all, loading, error }, reload] = usePrinters();
  // Only the printers that take this file (a sliced .gcode.3mf goes to Bambu Lab).
  const list = all.filter((p) => printerAccepts(p.kind, path));
  const [id, setId] = useState<string>(() => localStorage.getItem(LAST_KEY) ?? '');
  const [start, setStart] = useState(false);
  const [busy, setBusy] = useState(false);
  const chosen = list.find((p) => p.id === id) ?? list[0] ?? null;
  const [st, refresh] = useStatus(chosen?.id ?? null);
  if (error !== null)
    return (
      <PanelState
        kind="error"
        message={tc('printersFail')}
        detail={error}
        onRetry={() => void reload()}
      />
    );
  if (loading) return <PanelState kind="loading" rows={1} label={tc('checking')} />;
  if (!list.length) return <p className="cad-hint">{tc('sendNone')}</p>;
  const s = statusText(st);
  const send = async () => {
    if (!chosen) return;
    const file = path.split(/[\\/]/).pop() ?? path;
    if (
      start &&
      !(await confirmDialog(tc('sendConfirm', { file, name: chosen.name }), {
        okLabel: tc('sendBtn'),
      }))
    )
      return;
    setBusy(true);
    try {
      await api().printers.send(chosen.id, path, start);
      toast(start ? tc('sentStart', { name: chosen.name }) : tc('sent', { name: chosen.name }));
      refresh();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cad-send">
      <Field label={tc('slicePrinter')} className="cad-field">
        <Select
          value={chosen?.id ?? ''}
          onChange={(e) => {
            setId(e.target.value);
            localStorage.setItem(LAST_KEY, e.target.value);
          }}
          options={list.map((p) => ({ value: p.id, label: p.name }))}
        />
      </Field>
      <div className={`cad-printer-state ${s.kind}`} aria-live="polite">
        <span className={`cad-dot ${s.kind}`} aria-hidden /> {s.text}
      </div>
      {chosen?.kind === 'bambu' && !/\.3mf$/i.test(path) && (
        <p className="cad-print-line warn">{tc('bambuGcodeWarn')}</p>
      )}
      <Checkbox
        className="cad-check"
        label={tc('sendStart')}
        checked={start}
        onChange={(e) => setStart(e.target.checked)}
      />
      <Button
        variant="primary"
        size="sm"
        start={<Icon name="send" />}
        loading={busy}
        disabled={!st?.online || (start && (st.printing || st.paused))}
        onClick={() => void send()}
      >
        {tc('sendBtn')}
      </Button>
    </div>
  );
}
