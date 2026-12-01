/**
 * 4.1c: what an MCP server asks the user while it works.
 *
 * - A form (elicitation): the fields come from the server's schema; Enviar sends the values,
 *   Rechazar declines, Esc / Cancelar cancels.
 * - An AI answer (sampling): the user sees what the server wants asked, picks the model and
 *   allows it once, always for that server, or rejects it.
 *
 * Every window shows the questions; the first answer wins and the others close theirs.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  initialValues,
  validateElicit,
  type ElicitField,
  type ElicitValue,
  type McpAskView,
} from '../../../shared/mcpAsk';
import { api } from '../../store';
import { Button, Checkbox, Field, Input, Modal, Select, pushToast } from '../../ui';
import { tmcp } from './mcpAskStrings';
import './mcpAsk.css';

// ---------------- The queue (oldest first) ----------------

let queue: McpAskView[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function add(ask: McpAskView): void {
  if (queue.some((q) => q.id === ask.id)) return;
  queue = [...queue, ask].sort((a, b) => a.at - b.at);
  emit();
}
function drop(id: string): void {
  if (!queue.some((q) => q.id === id)) return;
  queue = queue.filter((q) => q.id !== id);
  emit();
}

async function answer(id: string, a: Parameters<ReturnType<typeof api>['mcp']['answer']>[1]) {
  drop(id);
  await api()
    .mcp.answer(id, a)
    .catch(() => false);
}

/** Mounted once (Modals): listens to main and shows the oldest question. */
export function McpAskHost() {
  const list = useSyncExternalStore(subscribe, () => queue);
  useEffect(() => {
    const a = api();
    // Partial APIs (tests that mount Modals with a stub) have no events nor MCP.
    if (typeof a.on !== 'function' || typeof a.mcp?.asks !== 'function') return;
    const off = a.on((ev) => {
      if (ev.type === 'mcp:ask') add(ev.ask);
      else if (ev.type === 'mcp:askDone') drop(ev.id);
      else if (ev.type === 'mcp:askNotice')
        pushToast(tmcp(ev.reason === 'budget' ? 'noticeBudget' : 'noticeNone', { s: ev.server }), {
          kind: 'error',
          duration: 8000,
        });
    });
    // Questions asked before this window opened (or before a reload).
    void a.mcp
      .asks()
      .then((l) => l.forEach(add))
      .catch(() => undefined);
    return off;
  }, []);
  const first = list[0];
  if (!first) return null;
  const pos = list.length > 1 ? tmcp('queue', { n: 1, t: list.length }) : '';
  return first.kind === 'elicit' ? (
    <ElicitDialog key={first.id} ask={first} pos={pos} />
  ) : (
    <SamplingDialog key={first.id} ask={first} pos={pos} />
  );
}

// ---------------- Form ----------------

/** "2026-11-30T10:15" (datetime-local) → RFC 3339 with the local offset. */
function withOffset(v: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)) return v;
  const off = -new Date(v).getTimezoneOffset();
  const p = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const sec = v.length === 16 ? ':00' : '';
  return `${v}${sec}${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
}

function ElicitDialog({ ask, pos }: { ask: Extract<McpAskView, { kind: 'elicit' }>; pos: string }) {
  const [values, setValues] = useState<Record<string, ElicitValue>>(() =>
    initialValues(ask.fields),
  );
  const [tried, setTried] = useState(false);
  const prepared = useMemo(() => {
    const out: Record<string, ElicitValue> = { ...values };
    for (const f of ask.fields)
      if (f.kind === 'string' && f.format === 'date-time' && typeof out[f.key] === 'string')
        out[f.key] = withOffset(out[f.key] as string);
    return out;
  }, [values, ask.fields]);
  const check = useMemo(() => validateElicit(ask.fields, prepared), [ask.fields, prepared]);
  const set = (k: string, v: ElicitValue) => setValues((o) => ({ ...o, [k]: v }));
  const submit = () => {
    setTried(true);
    if (Object.keys(check.errors).length) {
      const firstBad = ask.fields.find((f) => check.errors[f.key]);
      if (firstBad)
        document
          .querySelector<HTMLElement>(`.mcpask [data-field="${CSS.escape(firstBad.key)}"]`)
          ?.focus();
      return;
    }
    void answer(ask.id, { kind: 'elicit', action: 'accept', content: check.content });
  };
  const errorOf = (f: ElicitField) => {
    const e = tried ? check.errors[f.key] : undefined;
    return e ? tmcp(e.code, { n: e.limit ?? '' }) : undefined;
  };
  return (
    <Modal
      size="md"
      title={tmcp('elicitTitle', { s: ask.server })}
      description={pos || undefined}
      className="mcpask"
      onClose={() => void answer(ask.id, { kind: 'elicit', action: 'cancel' })}
      footer={
        <div className="mcpask-foot">
          <Button onClick={() => void answer(ask.id, { kind: 'elicit', action: 'cancel' })}>
            {tmcp('cancel')}
          </Button>
          <Button onClick={() => void answer(ask.id, { kind: 'elicit', action: 'decline' })}>
            {tmcp('decline')}
          </Button>
          <Button variant="primary" onClick={submit} data-testid="mcpask-send">
            {tmcp('send')}
          </Button>
        </div>
      }
    >
      <form
        className="mcpask-body"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {ask.message && <p className="mcpask-message">{ask.message}</p>}
        {ask.fields.map((f) => (
          <FieldFor
            key={f.key}
            id={`mcpask-${ask.id}-${f.key}`}
            field={f}
            value={values[f.key]}
            error={errorOf(f)}
            onChange={(v) => set(f.key, v)}
          />
        ))}
        <p className="mcpask-note">{tmcp('elicitNote', { s: ask.server })}</p>
        {/* Enter in a text field sends the form */}
        <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
      </form>
    </Modal>
  );
}

function FieldFor({
  id,
  field: f,
  value,
  error,
  onChange,
}: {
  id: string;
  field: ElicitField;
  value: ElicitValue | undefined;
  error?: string;
  onChange: (v: ElicitValue) => void;
}) {
  const label = (
    <>
      {f.title}
      {!f.required && f.kind !== 'boolean' && (
        <span className="mcpask-optional"> {tmcp('optional')}</span>
      )}
    </>
  );
  const hint =
    f.description || f.sensitive ? (
      <>
        {f.description}
        {f.sensitive && (
          <span className="mcpask-sensitive" role="note">
            {f.description ? ' ' : ''}
            {tmcp('sensitive')}
          </span>
        )}
      </>
    ) : undefined;
  if (f.kind === 'boolean')
    return (
      <div className="mcpask-check">
        <Checkbox
          id={id}
          data-field={f.key}
          label={f.title}
          checked={value === true}
          onCheckedChange={(c) => onChange(c)}
        />
        {f.description && <p className="mcpask-hint">{f.description}</p>}
      </div>
    );
  if (f.kind === 'multi') {
    const list = Array.isArray(value) ? value : [];
    return (
      <fieldset className="mcpask-multi" aria-invalid={error ? true : undefined}>
        <legend>{label}</legend>
        {f.description && <p className="mcpask-hint">{f.description}</p>}
        {f.options.map((o, i) => (
          <Checkbox
            key={o.value}
            id={i === 0 ? id : undefined}
            {...(i === 0 ? { 'data-field': f.key } : {})}
            label={o.label}
            checked={list.includes(o.value)}
            onCheckedChange={(c) =>
              onChange(c ? [...list, o.value] : list.filter((x) => x !== o.value))
            }
          />
        ))}
        {error && (
          <p className="mcpask-error" role="alert">
            {error}
          </p>
        )}
      </fieldset>
    );
  }
  return (
    <Field label={label} hint={hint} error={error}>
      {(p) =>
        f.kind === 'enum' ? (
          <Select
            {...p}
            data-field={f.key}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
            options={[
              ...(f.default === undefined ? [{ value: '', label: tmcp('choose') }] : []),
              ...f.options,
            ]}
          />
        ) : (
          <Input
            {...p}
            data-field={f.key}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
            required={f.required}
            autoComplete="off"
            spellCheck={false}
            {...(f.kind === 'number' || f.kind === 'integer'
              ? {
                  type: 'number',
                  step: f.kind === 'integer' ? 1 : 'any',
                  ...(f.minimum !== undefined ? { min: f.minimum } : {}),
                  ...(f.maximum !== undefined ? { max: f.maximum } : {}),
                }
              : {
                  type: f.sensitive
                    ? 'password'
                    : f.format === 'email'
                      ? 'email'
                      : f.format === 'uri'
                        ? 'url'
                        : f.format === 'date'
                          ? 'date'
                          : f.format === 'date-time'
                            ? 'datetime-local'
                            : 'text',
                  ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
                })}
          />
        )
      }
    </Field>
  );
}

// ---------------- AI answer ----------------

const money = (usd: number) => (usd < 0.01 && usd > 0 ? usd.toFixed(4) : usd.toFixed(2));

function SamplingDialog({
  ask,
  pos,
}: {
  ask: Extract<McpAskView, { kind: 'sampling' }>;
  pos: string;
}) {
  const [model, setModel] = useState(ask.model);
  const local = ask.models.find((m) => m.ref === model)?.local ?? false;
  const reject = () => void answer(ask.id, { kind: 'sampling', allow: 'no' });
  return (
    <Modal
      size="lg"
      title={tmcp('sampleTitle', { s: ask.server })}
      description={pos || undefined}
      className="mcpask"
      onClose={reject}
      footer={
        <div className="mcpask-foot">
          <Button onClick={reject}>{tmcp('reject')}</Button>
          <Button
            disabled={!model}
            onClick={() => void answer(ask.id, { kind: 'sampling', allow: 'always', model })}
          >
            {tmcp('always', { s: ask.server })}
          </Button>
          <Button
            variant="primary"
            disabled={!model}
            data-testid="mcpask-once"
            onClick={() => void answer(ask.id, { kind: 'sampling', allow: 'once', model })}
          >
            {tmcp('once')}
          </Button>
        </div>
      }
    >
      <div className="mcpask-body">
        <p className="mcpask-note">{tmcp('sampleNote', { s: ask.server })}</p>
        {ask.system && (
          <details className="mcpask-system">
            <summary>{tmcp('system')}</summary>
            <pre>{ask.system}</pre>
          </details>
        )}
        <ol className="mcpask-messages">
          {ask.messages.map((m, i) => (
            <li key={i} className={`mcpask-msg is-${m.role}`}>
              <span className="mcpask-role">{tmcp(m.role === 'user' ? 'you' : 'assistant')}</span>
              {m.text && <pre>{m.text}</pre>}
              {(m.images > 0 || m.audio > 0) && (
                <span className="mcpask-hint">
                  {[
                    m.images ? tmcp('images', { n: m.images }) : '',
                    m.audio ? tmcp('audio', { n: m.audio }) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </li>
          ))}
        </ol>
        {ask.models.length ? (
          <Field
            label={tmcp('model')}
            hint={ask.hints.length ? tmcp('hints', { h: ask.hints.join(', ') }) : undefined}
          >
            {(p) => (
              <Select
                {...p}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                options={ask.models.map((m) => ({
                  value: m.ref,
                  label: m.local ? `${m.ref} (${tmcp('local')})` : m.ref,
                }))}
              />
            )}
          </Field>
        ) : (
          <p className="mcpask-error" role="alert">
            {tmcp('noModel')}
          </p>
        )}
        <p className="mcpask-note" data-testid="mcpask-budget">
          {tmcp('tokens', { n: ask.maxTokens })}{' '}
          {local
            ? tmcp('budgetLocal')
            : tmcp('budget', { spent: money(ask.spent), budget: money(ask.budget) })}
          {ask.localOnly ? ` ${tmcp('localOnly')}` : ''}
        </p>
      </div>
    </Modal>
  );
}
