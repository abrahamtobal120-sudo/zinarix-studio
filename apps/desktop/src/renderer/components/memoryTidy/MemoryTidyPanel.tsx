import { useEffect, useState } from 'react';
import type { MemoryTidyState, MemoryView } from '../../../shared/api';
import type { TidyProposal } from '../../../shared/memoryTidy';
import { lang } from '../../i18n';
import { api, toast, toastOk } from '../../store';
import { Icon } from '../Icon';
import { Badge, Button, Checkbox, Input, Spinner } from '../../ui';
import { Toggle } from '../settings/Toggle';
import { ttidy } from './memoryTidyStrings';
import './memory-tidy.css';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function reasonText(p: TidyProposal, memories: readonly MemoryView[]): string {
  switch (p.reason) {
    case 'duplicate':
      return ttidy('reasonDuplicate');
    case 'similar':
      return ttidy('reasonSimilar');
    case 'contradiction':
      return ttidy('reasonContradiction', {
        // Without its final stop: the sentence around the quote has its own.
        text: (memories.find((m) => m.id === p.detail)?.text ?? p.detail ?? '').replace(
          /[.\s]+$/,
          '',
        ),
      });
    case 'stale':
      return ttidy('reasonStale');
    case 'missing-project':
      return ttidy('reasonMissingProject', { path: p.detail ?? '' });
    default:
      return ttidy('reasonAi', { text: p.detail ?? '' });
  }
}

const KIND = {
  merge: { key: 'kindMerge', tone: 'info', icon: 'layers' },
  remove: { key: 'kindRemove', tone: 'danger', icon: 'trash' },
  rewrite: { key: 'kindRewrite', tone: 'warn', icon: 'edit' },
} as const;

/**
 * Fase 2.4a: the proposals of the memory tidy-up, to approve in a list (Settings › Memories).
 * Every change is chosen by default; merge and rewrite texts can be edited before applying.
 */
export function MemoryTidyPanel({ memories }: { memories: readonly MemoryView[] }) {
  const [state, setState] = useState<MemoryTidyState | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  /** Proposals already shown (a new one comes chosen; one the user unchose stays so). */
  const [seen] = useState(() => new Set<string>());

  const take = (s: MemoryTidyState) => {
    setState(s);
    // New proposals come chosen; the user's choice on the ones already shown stays.
    setChosen((prev) => {
      const ids = new Set(s.proposals.map((p) => p.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      for (const p of s.proposals) if (!seen.has(p.id)) next.add(p.id);
      for (const p of s.proposals) seen.add(p.id);
      return next;
    });
  };
  useEffect(() => {
    void api()
      .knowledge.tidyState()
      .then(take)
      .catch(() => {});
    return api().on((ev) => {
      if (ev.type === 'memory:tidy') take(ev.state);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!state) return null;
  const proposals = state.proposals;
  const running = state.running || busy;
  const picked = proposals.filter((p) => chosen.has(p.id));

  const run = async () => {
    setBusy(true);
    try {
      take(await api().knowledge.tidyRun());
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    try {
      const ids = picked.map((p) => p.id);
      const own: Record<string, string> = {};
      for (const id of ids) if (edits[id] !== undefined) own[id] = edits[id]!;
      const r = await api().knowledge.tidyApply(ids, own);
      toastOk(ttidy('applied', { removed: r.removed, updated: r.updated }));
      if (r.skipped) toast(ttidy('skippedSome', { n: r.skipped }));
      take(await api().knowledge.tidyState());
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const dismiss = async () => {
    try {
      await api().knowledge.tidyDismiss(picked.map((p) => p.id));
      toast(ttidy('dismissed'));
      take(await api().knowledge.tidyState());
    } catch (e) {
      toast(errText(e));
    }
  };

  const when = state.lastRun ? new Date(state.lastRun).toLocaleString(lang) : '';
  const projectName = (p?: string) => p?.split(/[\\/]/).filter(Boolean).pop() ?? '';
  const scopeOf = (id: string) => {
    const m = memories.find((x) => x.id === id);
    return m ? (m.scope === 'global' ? ttidy('global') : projectName(m.project)) : '';
  };

  return (
    <section className="memory-tidy" aria-labelledby="memory-tidy-title">
      <div className="memory-tidy-head">
        <div className="memory-tidy-title">
          <h4 id="memory-tidy-title">{ttidy('title')}</h4>
          <p>{ttidy('intro')}</p>
        </div>
        <Button
          variant="secondary"
          disabled={running}
          start={running ? <Spinner size="sm" /> : <Icon name="sparkle" size={13} />}
          onClick={() => void run()}
        >
          {running ? ttidy('running') : ttidy('runNow')}
        </Button>
      </div>
      <Toggle
        label={ttidy('auto')}
        hint={ttidy('autoHint')}
        checked={state.auto}
        onChange={(on) =>
          void api()
            .knowledge.tidyAuto(on)
            .then(() => setState({ ...state, auto: on }))
            .catch((e: unknown) => toast(errText(e)))
        }
      />
      <p className="memory-tidy-status" role="status">
        {!state.lastRun
          ? ttidy('never')
          : state.lastModel
            ? ttidy('lastRunModel', { when, model: state.lastModel })
            : ttidy('lastRun', { when })}
        {state.lastRun && !proposals.length ? ` · ${ttidy('none')}` : ''}
      </p>
      {state.error && (
        <p className="memory-tidy-error">{ttidy('modelFailed', { error: state.error })}</p>
      )}
      {proposals.length > 0 && (
        <>
          <div className="memory-tidy-bar">
            <strong>{ttidy('pending', { n: proposals.length })}</strong>
            <Checkbox
              label={ttidy('selectAll')}
              checked={picked.length === proposals.length}
              onCheckedChange={(on) =>
                setChosen(on ? new Set(proposals.map((p) => p.id)) : new Set())
              }
            />
          </div>
          <ul className="memory-tidy-list">
            {proposals.map((p) => {
              const k = KIND[p.kind];
              const removed = new Set(
                p.kind === 'merge'
                  ? p.items.filter((i) => i.id !== p.keep).map((i) => i.id)
                  : p.kind === 'remove'
                    ? p.items.map((i) => i.id)
                    : [],
              );
              return (
                <li key={p.id} className={chosen.has(p.id) ? 'is-chosen' : undefined}>
                  <Checkbox
                    aria-label={ttidy('choose')}
                    checked={chosen.has(p.id)}
                    onCheckedChange={(on) =>
                      setChosen((prev) => {
                        const next = new Set(prev);
                        if (on) next.add(p.id);
                        else next.delete(p.id);
                        return next;
                      })
                    }
                  />
                  <div className="memory-tidy-body">
                    <div className="memory-tidy-meta">
                      <Badge tone={k.tone} icon={<Icon name={k.icon} size={11} />}>
                        {ttidy(k.key)}
                      </Badge>
                      <span className="memory-tidy-reason">{reasonText(p, memories)}</span>
                    </div>
                    <ul className="memory-tidy-items">
                      {p.items.map((i) => (
                        <li key={i.id} className={removed.has(i.id) ? 'is-removed' : undefined}>
                          {removed.has(i.id) ? <del>{i.text}</del> : <span>{i.text}</span>}
                          <span className="memory-tidy-scope">{scopeOf(i.id)}</span>
                        </li>
                      ))}
                    </ul>
                    {p.kind !== 'remove' && (
                      <label className="memory-tidy-result">
                        <span>{ttidy('result')}</span>
                        <Input
                          aria-label={ttidy('resultEdit')}
                          value={edits[p.id] ?? p.text ?? ''}
                          maxLength={600}
                          onChange={(e) => setEdits({ ...edits, [p.id]: e.target.value })}
                        />
                      </label>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="memory-tidy-actions">
            <Button
              variant="primary"
              disabled={!picked.length || running}
              start={<Icon name="check" size={13} />}
              onClick={() => void apply()}
            >
              {ttidy('apply', { n: picked.length })}
            </Button>
            <Button
              variant="ghost"
              disabled={!picked.length || running}
              onClick={() => void dismiss()}
            >
              {ttidy('dismiss')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
