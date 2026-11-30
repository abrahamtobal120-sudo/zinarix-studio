import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { DevRequestView } from '../../../shared/api';
import { announce } from '../../announce';
import { api } from '../../store';
import { Button, PanelState, Select } from '../../ui';
import { mountedRows, rowRange, scrollToRow, useListWindow, useRowHeight } from '../../virtualList';
import { Icon } from '../Icon';
import { tdev, type KeyDev } from './devStrings';
import {
  clockTime,
  filterRequests,
  formatMs,
  formatUsd,
  requestOk,
  requestProviders,
  requestTotals,
  type RequestStatusFilter,
} from './requests';

/** `dev:requests` is asked this often while the view is on screen. */
export const REQUESTS_POLL_MS = 1500;
/** Height of a row until the stylesheet's one is measured. */
const ROW = 28;

const ROLE: Record<DevRequestView['role'], KeyDev> = {
  chat: 'rqRoleChat',
  agent: 'rqRoleAgent',
  edit: 'rqRoleEdit',
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const num = (n: number) => n.toLocaleString();

/** "200" or "Error" with its icon, as a word (never colour alone). */
function statusLabel(r: DevRequestView): string {
  return requestOk(r)
    ? `${tdev('rqOk')} · ${r.status}`
    : r.status === 'error'
      ? tdev('rqError')
      : `${tdev('rqError')} · ${r.status}`;
}

/** Same list (by id), so the poll does not redraw for nothing. */
const sameList = (a: readonly DevRequestView[], b: readonly DevRequestView[]) =>
  a.length === b.length && a.every((r, i) => r.id === b[i]!.id);

/**
 * "Peticiones de IA" of the developer panel (Rediseño F7.4.5): the requests to AI providers the
 * main process keeps in memory (devRequests.ts), newest first. Only the closed list of fields
 * comes here: no messages, headers, keys or URLs. Polled while this view is mounted.
 */
export function RequestsViewer() {
  const [list, setList] = useState<DevRequestView[]>([]);
  const [load, setLoad] = useState<'loading' | 'ready' | { error: string }>('loading');
  const [attempt, setAttempt] = useState(0);
  const [provider, setProvider] = useState('');
  const [status, setStatus] = useState<RequestStatusFilter>('all');
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const ask = async () => {
      try {
        const got = await api().dev.requests();
        if (!alive) return;
        setList((old) => (sameList(old, got) ? old : got));
        setLoad('ready');
      } catch (err) {
        if (alive) setLoad({ error: errorText(err) });
        return; // "Reintentar" starts again
      }
      if (alive) timer = window.setTimeout(() => void ask(), REQUESTS_POLL_MS);
    };
    void ask();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [attempt]);

  const providers = useMemo(() => requestProviders(list), [list]);
  const shown = useMemo(
    () => filterRequests(list, provider, status).reverse(),
    [list, provider, status],
  );
  const totals = useMemo(() => requestTotals(shown), [shown]);
  const activeIdx = active === null ? -1 : shown.findIndex((r) => r.id === active);
  const activeEntry = activeIdx >= 0 ? shown[activeIdx] : undefined;

  const win = useListWindow<HTMLDivElement>(ROW);
  const rowH = useRowHeight(win.el, '.dev-req-row', ROW);
  const mounted = mountedRows(rowRange(win.top, win.height, rowH, shown.length), shown.length, [
    activeIdx,
  ]);

  const clear = async () => {
    try {
      await api().dev.requestsClear();
      setList([]);
      setActive(null);
      announce(tdev('rqCleared'));
    } catch (err) {
      announce(tdev('rqClearFailed', { err: errorText(err) }), { urgent: true });
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(shown, null, 2));
      announce(tdev('rqCopied', { n: shown.length }));
    } catch {
      announce(tdev('rqCopyFailed'), { urgent: true });
    }
  };

  /** Puts the keyboard on row `i` and scrolls just enough to show it. */
  const goTo = (i: number) => {
    if (!shown.length) return;
    const to = Math.max(0, Math.min(i, shown.length - 1));
    setActive(shown[to]!.id);
    const el = win.el;
    if (el) {
      const top = scrollToRow(to, el.scrollTop, el.clientHeight, rowH);
      if (top !== null) el.scrollTop = top;
    }
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const page = Math.max(1, Math.floor((win.el?.clientHeight ?? ROW * 10) / rowH) - 1);
    const at = activeIdx;
    let handled = true;
    if (e.key === 'ArrowDown') goTo(at + 1);
    else if (e.key === 'ArrowUp') goTo(at < 0 ? 0 : at - 1);
    else if (e.key === 'PageDown') goTo(at + page);
    else if (e.key === 'PageUp') goTo(at - page);
    else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(shown.length - 1);
    else if (e.key === 'Escape' && active !== null) setActive(null);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const renderRow = (i: number) => {
    const r = shown[i]!;
    const ok = requestOk(r);
    const time = clockTime(r.startedAt);
    const duration = formatMs(r.durationMs);
    return (
      <div
        key={r.id}
        id={`dev-req-${r.id}`}
        role="option"
        className={`dev-req-row${ok ? '' : ' is-error'}${r.id === active ? ' is-active' : ''}`}
        aria-selected={r.id === active}
        aria-setsize={shown.length}
        aria-posinset={i + 1}
        aria-label={tdev('rqRowName', {
          time,
          provider: r.provider,
          model: r.model,
          status: statusLabel(r),
          duration,
        })}
        onClick={() => setActive(r.id)}
      >
        <span className="dev-req-time">{time}</span>
        <span className="dev-req-provider">{r.provider}</span>
        <span className="dev-req-model">{r.model}</span>
        <span className="dev-req-status">
          <Icon name={ok ? 'check' : 'x'} size={12} />
          {ok ? String(r.status) : tdev('rqError')}
        </span>
        <span className="dev-req-num">{duration}</span>
        <span className="dev-req-num">{formatMs(r.firstTokenMs)}</span>
        <span className="dev-req-num">{`${num(r.inputTokens)} / ${num(r.outputTokens)}`}</span>
        <span className="dev-req-num">{formatUsd(r.costUsd)}</span>
      </div>
    );
  };

  // The mounted rows, with a spacer as tall as each run of rows left out.
  const windowed: ReactNode[] = [];
  let next = 0;
  const gap = (to: number) => {
    if (to > next)
      windowed.push(
        <div key={`gap:${next}`} aria-hidden="true" style={{ height: (to - next) * rowH }} />,
      );
  };
  for (const i of mounted) {
    gap(i);
    windowed.push(renderRow(i));
    next = i + 1;
  }
  gap(shown.length);

  let body: ReactNode;
  if (load === 'loading') body = <PanelState kind="loading" rows={4} label={tdev('rqLoading')} />;
  else if (typeof load === 'object')
    body = (
      <PanelState
        kind="error"
        message={tdev('rqLoadFailed')}
        detail={load.error}
        onRetry={() => {
          setLoad('loading');
          setAttempt((a) => a + 1);
        }}
      />
    );
  else if (!list.length)
    body = (
      <PanelState
        kind="empty"
        icon={<Icon name="send" size={28} />}
        title={tdev('rqEmpty')}
        hint={tdev('rqEmptyHint')}
      />
    );
  else if (!shown.length)
    body = (
      <PanelState
        kind="empty"
        icon={<Icon name="filter" size={28} />}
        title={tdev('rqNoMatch')}
        hint={tdev('rqNoMatchHint')}
      />
    );

  const detail: [KeyDev, string][] = activeEntry
    ? [
        ['rqStarted', new Date(activeEntry.startedAt).toLocaleString()],
        ['rqProvider', activeEntry.provider || tdev('rqNone')],
        ['rqModel', activeEntry.model || tdev('rqNone')],
        ['rqRole', tdev(ROLE[activeEntry.role])],
        ['rqHost', activeEntry.host || tdev('rqNone')],
        ['rqStatus', statusLabel(activeEntry)],
        ['rqErrorKind', activeEntry.errorKind ?? tdev('rqNone')],
        ['rqDuration', formatMs(activeEntry.durationMs)],
        ['rqFirstToken', formatMs(activeEntry.firstTokenMs)],
        ['rqInput', num(activeEntry.inputTokens)],
        ['rqOutput', num(activeEntry.outputTokens)],
        ['rqCached', num(activeEntry.cachedTokens)],
        ['rqCost', formatUsd(activeEntry.costUsd)],
        ['rqStreamed', activeEntry.streamed ? tdev('rqYes') : tdev('rqNo')],
        ['rqToolCalls', num(activeEntry.toolCalls)],
        ['rqRetries', num(activeEntry.retries)],
      ]
    : [];

  return (
    <div className="dev-req">
      <p className="dev-req-privacy">
        <Icon name="lock" size={14} />
        {tdev('rqPrivacy')}
      </p>
      <div className="dev-req-bar" role="group" aria-label={tdev('rqToolbar')}>
        <Select
          className="dev-req-select"
          aria-label={tdev('rqProvider')}
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
          options={[
            { value: '', label: tdev('rqAllProviders') },
            ...providers.map((p) => ({ value: p, label: p })),
            // A filter on a provider whose requests were cleared stays until changed.
            ...(provider && !providers.includes(provider)
              ? [{ value: provider, label: provider }]
              : []),
          ]}
        />
        <Select
          className="dev-req-select"
          aria-label={tdev('rqStatus')}
          value={status}
          onChange={(e) => setStatus(e.target.value as RequestStatusFilter)}
          options={[
            { value: 'all', label: tdev('rqAllStatus') },
            { value: 'ok', label: tdev('rqOkOnly') },
            { value: 'error', label: tdev('rqErrorOnly') },
          ]}
        />
        <Button
          size="sm"
          start={<Icon name="trash" size={14} />}
          disabled={!list.length}
          onClick={() => void clear()}
        >
          {tdev('rqClear')}
        </Button>
        <Button
          size="sm"
          start={<Icon name="copy" size={14} />}
          disabled={!shown.length}
          onClick={() => void copy()}
        >
          {tdev('rqCopy')}
        </Button>
      </div>
      <dl className="dev-req-totals" aria-label={tdev('rqTotals')}>
        <div>
          <dt>{tdev('rqTotalCount')}</dt>
          <dd data-req="count">{num(totals.count)}</dd>
        </div>
        <div>
          <dt>{tdev('rqTotalErrors')}</dt>
          <dd data-req="errors">{num(totals.errors)}</dd>
        </div>
        <div>
          <dt>{tdev('rqTotalTokens')}</dt>
          <dd data-req="tokens">{`${num(totals.inputTokens)} / ${num(totals.outputTokens)}`}</dd>
        </div>
        <div>
          <dt>{tdev('rqTotalCost')}</dt>
          <dd data-req="cost">{formatUsd(totals.costUsd)}</dd>
        </div>
        <div>
          <dt>{tdev('rqTotalMean')}</dt>
          <dd data-req="mean">{formatMs(totals.meanMs)}</dd>
        </div>
      </dl>
      {body ?? (
        <>
          <div className="dev-req-head" aria-hidden="true">
            <span className="dev-req-time">{tdev('rqTime')}</span>
            <span className="dev-req-provider">{tdev('rqProvider')}</span>
            <span className="dev-req-model">{tdev('rqModel')}</span>
            <span className="dev-req-status">{tdev('rqStatus')}</span>
            <span className="dev-req-num">{tdev('rqDuration')}</span>
            <span className="dev-req-num">{tdev('rqFirstToken')}</span>
            <span className="dev-req-num">{tdev('rqTokens')}</span>
            <span className="dev-req-num">{tdev('rqCost')}</span>
          </div>
          <div
            ref={win.ref}
            className="dev-req-list"
            role="listbox"
            tabIndex={0}
            aria-label={tdev('rqList')}
            aria-activedescendant={activeEntry ? `dev-req-${activeEntry.id}` : undefined}
            onScroll={win.onScroll}
            onKeyDown={onListKey}
          >
            {windowed}
          </div>
          <section className="dev-req-detail" aria-labelledby="dev-req-detail-title">
            <h3 id="dev-req-detail-title" className="dev-req-detail-title">
              {tdev('rqDetail')}
            </h3>
            {activeEntry ? (
              <dl className="dev-req-fields">
                {detail.map(([k, v]) => (
                  <div key={k}>
                    <dt>{tdev(k)}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="dev-req-detail-empty">{tdev('rqDetailEmpty')}</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
