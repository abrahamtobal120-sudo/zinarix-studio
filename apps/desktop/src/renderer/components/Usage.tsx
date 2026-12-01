import { useEffect, useMemo, useState } from 'react';
import type { UsageReport, UsageRowView } from '../../shared/api';
import { t } from '../i18n';
import { errText } from '../errText';
import {
  Button,
  IconButton,
  Input,
  PanelState,
  ProgressBar,
  SegmentedControl,
  Tooltip,
} from '../ui';
import { appLocale, formatMonth, formatUsd as usd } from '../format';
import { ProviderLogo, providerColor as color } from './ProviderLogo';
import { api, refreshSettings, setState } from '../store';
import { Icon } from './Icon';
import { ModalShell } from './ModalShell';
import { ModalCloseButton } from '../ui/Modal';
import { tcap } from '../tableStrings';
function tokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}
function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** "2026-11-26" as a short date in the app language. */
function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString(appLocale, { day: 'numeric', month: 'short' });
}
/** First letter of the provider name: the legend tells providers apart by more than color. */
const initial = (name: string) => name.trim().charAt(0).toUpperCase() || '?';

/** Credits consumed per provider: today, this month, 30-day chart and monthly budgets. */
export function UsagePanel() {
  const [report, setReport] = useState<UsageReport | null>(null);
  const [period, setPeriod] = useState<'today' | 'month'>('month');
  const [editing, setEditing] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState('');
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);
  const close = () => setState({ modal: null });

  const [loadError, setLoadError] = useState<string | null>(null);

  const load = async () => {
    try {
      setReport(await api().ai.usage());
      setLoadError(null);
    } catch (e) {
      setLoadError(errText(e));
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const providers = useMemo(() => {
    if (!report) return [] as string[];
    const all = new Set([
      ...report.month.map((r) => r.provider),
      ...report.days.map((d) => d.provider),
    ]);
    return [...all];
  }, [report]);

  const chart = useMemo(() => {
    if (!report)
      return {
        days: [] as { day: string; parts: { provider: string; cost: number }[]; total: number }[],
        max: 0,
      };
    const days: { day: string; parts: { provider: string; cost: number }[]; total: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const day = localDay(new Date(Date.now() - i * 86_400_000));
      const parts = report.days
        .filter((d) => d.day === day)
        .map((d) => ({ provider: d.provider, cost: d.costUsd }));
      days.push({ day, parts, total: parts.reduce((s, p) => s + p.cost, 0) });
    }
    return { days, max: Math.max(0, ...days.map((d) => d.total)) };
  }, [report]);

  if (!report) {
    return (
      <ModalShell onClose={close} className="usage" label={t('usageTitle')}>
        {loadError !== null ? (
          <PanelState
            kind="error"
            message={t('panelLoadFailed')}
            detail={loadError}
            onRetry={() => {
              setLoadError(null);
              void load();
            }}
          />
        ) : (
          <PanelState kind="loading" />
        )}
      </ModalShell>
    );
  }

  const rows: UsageRowView[] = period === 'today' ? report.today : report.month;
  const total = (r: UsageRowView[]) => r.reduce((s, x) => s + x.costUsd, 0);
  const totalReq = report.month.reduce((s, x) => s + x.requests, 0);
  const monthName = formatMonth(new Date());
  const nameOf = (p: string) => report.month.find((r) => r.provider === p)?.name ?? p;
  // The chart is one image for screen readers; this sentence sums it up (the table has the rest).
  const peak = chart.days.reduce((a, b) => (b.total > a.total ? b : a), chart.days[0]!);
  const chartLabel = t('usageChartLabel', {
    total: usd(chart.days.reduce((s, d) => s + d.total, 0)),
    max: usd(peak.total),
    date: dayLabel(peak.day),
  });

  const startEdit = (provider: string, value: string) => {
    setEditing(provider);
    setBudgetInput(value);
    setBudgetError(null);
  };
  /** Saves the typed budget; an invalid one shows why and keeps the current budget. */
  const saveBudget = async (provider: string) => {
    const n = Number(budgetInput.trim().replace(',', '.'));
    if (!budgetInput.trim() || !Number.isFinite(n) || n <= 0) {
      setBudgetError(t('budgetInvalid'));
      return;
    }
    await writeBudget(provider, n);
  };
  const writeBudget = async (provider: string, monthly: number | null) => {
    try {
      await api().ai.setBudget(provider, monthly === null ? null : { monthly });
    } catch (e) {
      setBudgetError(e instanceof Error ? e.message : String(e));
      return;
    }
    setEditing(null);
    setBudgetError(null);
    await load();
    await refreshSettings();
  };

  return (
    <ModalShell onClose={close} className="usage" labelledBy="usage-title">
      <ModalCloseButton corner onClick={close} />
      <h2 id="usage-title">
        <Icon name="chart" size={20} /> {t('usageTitle')}
      </h2>
      <div className="usage-cards">
        <div className="usage-card">
          <span className="dim">{t('usageToday')}</span>
          <strong>{usd(total(report.today))}</strong>
          <span className="dim small">
            {t('nRequests', { n: report.today.reduce((s, x) => s + x.requests, 0) })}
          </span>
        </div>
        <div className="usage-card">
          <span className="dim">{t('usageMonth')}</span>
          <strong>{usd(total(report.month))}</strong>
          <span className="dim small">{monthName}</span>
        </div>
        <div className="usage-card">
          <span className="dim">{t('usageRequests')}</span>
          <strong>{totalReq}</strong>
          <span className="dim small">{t('nProviders', { n: report.month.length })}</span>
        </div>
      </div>

      <div className="usage-chart-head">
        <span>{t('last30')}</span>
        <span className="usage-legend">
          {providers.map((p) => {
            const name = nameOf(p);
            return (
              <span key={p}>
                <i
                  className="usage-swatch"
                  style={{ ['--swatch' as string]: color(p) }}
                  aria-hidden="true"
                >
                  {initial(name)}
                </i>{' '}
                {name}
              </span>
            );
          })}
        </span>
        {chart.max > 0 && (
          <Button size="sm" variant="ghost" pressed={asTable} onClick={() => setAsTable(!asTable)}>
            {t('usageAsTable')}
          </Button>
        )}
      </div>
      {chart.max === 0 ? (
        <PanelState kind="empty" icon={<Icon name="chart" size={20} />} title={t('usageNoSpend')} />
      ) : asTable ? (
        <table className="usage-table usage-days">
          <caption className="ui-sr-only">{tcap('usageDays')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('usageDay')}</th>
              {providers.map((p) => (
                <th key={p} scope="col" className="num">
                  {nameOf(p)}
                </th>
              ))}
              <th scope="col" className="num">
                {t('usageTotal')}
              </th>
            </tr>
          </thead>
          <tbody>
            {chart.days.map((d) => (
              <tr key={d.day}>
                <th scope="row">{dayLabel(d.day)}</th>
                {providers.map((p) => (
                  <td key={p} className="num">
                    {usd(d.parts.find((x) => x.provider === p)?.cost ?? 0)}
                  </td>
                ))}
                <td className="num">
                  <strong>{usd(d.total)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="usage-chart" role="img" aria-label={chartLabel}>
          {chart.days.map((d) => (
            <div key={d.day} className="usage-bar" title={`${dayLabel(d.day)} · ${usd(d.total)}`}>
              <div className="usage-stack" style={{ height: `${(d.total / chart.max) * 100}%` }}>
                {d.parts.map((p) => (
                  <div
                    key={p.provider}
                    style={{ flex: d.total ? p.cost / d.total : 1, background: color(p.provider) }}
                  />
                ))}
              </div>
              <span className="usage-day">{Number(d.day.slice(-2))}</span>
            </div>
          ))}
        </div>
      )}

      <SegmentedControl
        className="usage-tabs"
        size="sm"
        label={t('usagePeriod')}
        value={period}
        onValueChange={setPeriod}
        options={[
          { value: 'today', label: t('usageToday') },
          { value: 'month', label: t('usageMonth') },
        ]}
      />
      {rows.length === 0 ? (
        <PanelState kind="empty" icon={<Icon name="chart" size={20} />} title={t('usageNone')} />
      ) : (
        <table className="usage-table">
          <caption className="ui-sr-only">{tcap('usageProviders')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('provider')}</th>
              <th scope="col" className="num">
                {t('usageRequests')}
              </th>
              <th scope="col" className="num">
                {t('usageTokIn')}
              </th>
              <th scope="col" className="num">
                {t('usageTokOut')}
              </th>
              <th scope="col" className="num">
                {t('cost')}
              </th>
              <th scope="col">{t('monthlyBudget')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const budget = report.budgets[r.provider]?.monthly;
              const monthSpend = report.month.find((m) => m.provider === r.provider)?.costUsd ?? 0;
              const pct = budget ? Math.min(100, (monthSpend / budget) * 100) : 0;
              return (
                <tr key={r.provider}>
                  <td>
                    <span className="usage-prov">
                      <i className="usage-dot" style={{ background: color(r.provider) }} />
                      <ProviderLogo id={r.provider} name={r.name} size={22} /> {r.name}
                    </span>
                  </td>
                  <td className="num">{r.requests}</td>
                  <td className="num">{tokens(r.inputTokens)}</td>
                  <td className="num">{tokens(r.outputTokens)}</td>
                  <td className="num">
                    <strong>{usd(r.costUsd)}</strong>
                    {r.unpricedRequests > 0 && (
                      <>
                        {' '}
                        <Tooltip content={t('unpricedHint')}>
                          <span className="dim small" tabIndex={0} aria-label={t('unpricedHint')}>
                            +{r.unpricedRequests}?
                          </span>
                        </Tooltip>
                      </>
                    )}
                  </td>
                  <td className="usage-budget">
                    {editing === r.provider ? (
                      <>
                        <span className="row">
                          $
                          <Input
                            autoFocus
                            value={budgetInput}
                            placeholder="10"
                            inputMode="decimal"
                            aria-label={`${t('monthlyBudget')} · ${r.name} (USD)`}
                            invalid={!!budgetError}
                            aria-describedby={budgetError ? `budget-err-${r.provider}` : undefined}
                            onChange={(e) => {
                              setBudgetInput(e.target.value);
                              setBudgetError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void saveBudget(r.provider);
                              if (e.key === 'Escape') {
                                // Cancels the edit only (the shell would close the modal).
                                e.preventDefault();
                                setEditing(null);
                              }
                            }}
                          />
                          <IconButton
                            size="sm"
                            aria-label={t('budgetSave')}
                            icon={<Icon name="check" size={13} />}
                            onClick={() => void saveBudget(r.provider)}
                          />
                          {budget && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void writeBudget(r.provider, null)}
                            >
                              {t('budgetRemove')}
                            </Button>
                          )}
                        </span>
                        {budgetError && (
                          <span id={`budget-err-${r.provider}`} className="err small" role="alert">
                            {budgetError}
                          </span>
                        )}
                      </>
                    ) : budget ? (
                      <span
                        className={`usage-budget-row ${pct >= 100 ? 'over' : pct >= 80 ? 'warn' : ''}`}
                      >
                        <ProgressBar
                          value={pct / 100}
                          label={t('budgetOf', { name: r.name })}
                          className="usage-budget-bar"
                        />
                        <span className="budget-text">
                          {pct >= 80 && <Icon name="warning" size={12} />}
                          {pct >= 100
                            ? `${t('budgetOver')} · `
                            : pct >= 80
                              ? `${t('budgetNear')} · `
                              : ''}
                          {Math.round(pct)}% · {usd(monthSpend)} / {usd(budget)}
                        </span>
                        <IconButton
                          size="sm"
                          aria-label={t('budgetEdit', { name: r.name })}
                          icon={<Icon name="edit" size={13} />}
                          onClick={() => startEdit(r.provider, String(budget))}
                        />
                      </span>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => startEdit(r.provider, '')}>
                        + {t('setBudget')}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="dim small">{t('usageNote')}</p>
    </ModalShell>
  );
}
