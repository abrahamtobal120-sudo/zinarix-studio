import { useState } from 'react';
import type {
  PluginReview,
  ScanCategory,
  ScanFinding,
  ScanRisk,
  ScanSeverity,
} from '../../../shared/pluginScan';
import { toast } from '../../store';
import { Badge, Button, Checkbox, type BadgeTone } from '../../ui';
import { Icon } from '../Icon';
import { findingText, trv, type ReviewKey } from './reviewStrings';
import './plugins.css';

const RISK_TONE: Record<ScanRisk, BadgeTone> = { low: 'ok', medium: 'warn', high: 'danger' };
const SEV_TONE: Record<ScanSeverity, BadgeTone> = {
  high: 'danger',
  medium: 'warn',
  low: 'info',
  info: 'neutral',
};
const CATEGORIES: ScanCategory[] = ['prompt', 'commands', 'network', 'permissions', 'files'];

const size = (b: number) =>
  b >= 1024 * 1024
    ? `${(b / 1024 / 1024).toFixed(1)} MB`
    : b >= 1024
      ? `${Math.round(b / 1024)} KB`
      : `${b} B`;

export function RiskBadge({ risk }: { risk: ScanRisk }) {
  return (
    <Badge tone={RISK_TONE[risk]}>
      <Icon name={risk === 'low' ? 'shield' : 'warning'} size={11} /> {trv(`risk.${risk}`)}
    </Badge>
  );
}

function Finding({ f }: { f: ScanFinding }) {
  return (
    <li className="review-finding">
      <Badge tone={SEV_TONE[f.severity]}>{trv(`sev.${f.severity}`)}</Badge>
      <span className="review-finding-text">
        {findingText(f.code, f.params)}
        {f.file && (
          <span className="dim">
            {' '}
            · {f.file}
            {f.line ? `:${f.line}` : ''}
          </span>
        )}
        {f.excerpt && <code className="review-excerpt">{f.excerpt}</code>}
      </span>
    </li>
  );
}

/** The command that runs the bench with and without the plugin (copied, not run here). */
export function benchCommand(dir: string): string {
  return `node evals/compare-plugin.mjs --plugin "${dir}" --model ollama/qwen2.5-coder:7b`;
}

/** 4.3c: a plugin's review: risk, context cost, what it runs, where it connects, findings. */
export function PluginReviewView({ review, dir }: { review: PluginReview; dir?: string }) {
  const [all, setAll] = useState(false);
  const worth = review.findings.filter((f) => f.severity !== 'info');
  // Every finding worth reading is shown; "Show all" adds the informative ones.
  const shown = all ? review.findings : worth;
  const c = review.cost;
  const pending = c.parts.filter((p) => p.tokens === null).map((p) => p.name);
  return (
    <div className={`review review-${review.risk}`} aria-label={trv('titleInstalled')}>
      <div className="review-head">
        <RiskBadge risk={review.risk} />
        <span className="small">{trv(`riskHint.${review.risk}`)}</span>
      </div>

      <section className="review-block" aria-label={trv('cost')}>
        <h4 className="small">
          <Icon name="chart" size={12} /> {trv('cost')}
        </h4>
        <p className="small">
          {!c.always && pending.length ? (
            <b>{trv('costOnlyMcp', { servers: pending.join(', ') })}</b>
          ) : c.always ? (
            <>
              <b>{trv('costAlways', { n: c.always.toLocaleString() })}</b>
              {pending.length > 0 && (
                <span className="dim">
                  {' '}
                  · {trv('costPending', { servers: pending.join(', ') })}
                </span>
              )}
            </>
          ) : review.format === 'acp' ? (
            trv('costAcp')
          ) : (
            trv('costNone')
          )}
        </p>
        {c.parts.length > 0 && (
          <dl className="plugin-contents small">
            {c.parts.map((p) => (
              <div key={`${p.kind}-${p.name}`}>
                <dt>{trv(`part.${p.kind}` as ReviewKey, { name: p.name })}</dt>
                <dd>{p.tokens === null ? trv('measuredLater') : trv('tokens', { n: p.tokens })}</dd>
              </div>
            ))}
          </dl>
        )}
        {c.parts.some((p) => p.kind === 'tool') && <p className="dim small">{trv('toolsNote')}</p>}
        {c.onUse.length > 0 && (
          <p className="dim small">
            {trv('onUse')}:{' '}
            {c.onUse
              .map(
                (u) =>
                  `${trv(`use.${u.kind}` as ReviewKey, { name: u.name })} ${trv('tokens', { n: u.tokens })}`,
              )
              .join(' · ')}
          </p>
        )}
      </section>

      {review.commands.length > 0 && (
        <section className="review-block" aria-label={trv('commands')}>
          <h4 className="small">
            <Icon name="terminal" size={12} /> {trv('commands')}
          </h4>
          <ul className="review-commands small">
            {review.commands.map((x, i) => (
              <li key={i}>
                <span className="dim">{trv(`cmd.${x.kind}`, { name: x.name })}</span>
                <code>{x.command}</code>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="review-block" aria-label={trv('hosts')}>
        <h4 className="small">
          <Icon name="globe" size={12} /> {trv('hosts')}
        </h4>
        <p className="small">
          {review.hosts.length
            ? review.hosts.join(', ')
            : review.commands.some((x) => x.kind === 'mcp')
              ? trv('noHostsMcp')
              : trv('noHosts')}
        </p>
      </section>

      {shown.length > 0 && (
        <section className="review-block" aria-label={trv('titleInstalled')}>
          {CATEGORIES.map((cat) => {
            const list = shown.filter((f) => f.category === cat);
            if (!list.length) return null;
            return (
              <div key={cat}>
                <h4 className="small">{trv(`cat.${cat}`)}</h4>
                <ul className="review-findings small">
                  {list.map((f, i) => (
                    <Finding key={`${f.code}-${f.file ?? ''}-${f.line ?? i}-${i}`} f={f} />
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      )}
      <div className="review-foot small">
        <span className="dim">
          {review.format !== 'acp' &&
            trv('files', { n: review.files.count, size: size(review.files.bytes) })}
        </span>
        {review.findings.length > shown.length || all ? (
          <Button size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>
            {all ? trv('showLess') : trv('showAll', { n: review.findings.length })}
          </Button>
        ) : null}
      </div>

      {dir && (
        <section className="review-block" aria-label={trv('bench')}>
          <h4 className="small">
            <Icon name="beaker" size={12} /> {trv('bench')}
          </h4>
          <p className="dim small">{trv('benchHint')}</p>
          <div className="review-bench">
            <code>{benchCommand(dir)}</code>
            <Button
              size="sm"
              variant="ghost"
              start={<Icon name="copy" size={12} />}
              onClick={() =>
                void navigator.clipboard
                  .writeText(benchCommand(dir))
                  .then(() => toast(trv('copied')))
              }
            >
              {trv('copy')}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * The step before installing: every plugin's review, and "Install" (a high risk needs the
 * box "I read the review…" first; main refuses it otherwise).
 */
export function InstallReview({
  reviews,
  dir,
  busy,
  onInstall,
  onCancel,
  children,
}: {
  reviews: PluginReview[];
  dir?: string;
  busy: boolean;
  onInstall?: (acceptRisk: boolean) => void;
  onCancel: () => void;
  /** Extra content between the review and the buttons (the store's form of keys). */
  children?: (accepted: boolean, needsAccept: boolean) => React.ReactNode;
}) {
  const [accepted, setAccepted] = useState(false);
  const high = reviews.some((r) => r.risk === 'high');
  return (
    <div className="review-install" role="group" aria-label={trv('title')}>
      <h4>{trv('title')}</h4>
      {reviews.length > 1 && <p className="dim small">{trv('several', { n: reviews.length })}</p>}
      {reviews.map((r) => (
        <div key={r.name}>
          {reviews.length > 1 && (
            <p className="small">
              <b>{r.name}</b>
              {r.version && <span className="dim"> v{r.version}</span>}
            </p>
          )}
          <PluginReviewView review={r} dir={dir} />
        </div>
      ))}
      {high && (
        <Checkbox
          label={trv('accept')}
          checked={accepted}
          onCheckedChange={setAccepted}
          className="review-accept"
        />
      )}
      {children?.(accepted, high)}
      {onInstall && (
        <div className="store-form-actions">
          <Button
            variant={high ? 'danger' : 'primary'}
            disabled={busy || (high && !accepted)}
            onClick={() => onInstall(high && accepted)}
          >
            {busy ? trv('reviewing') : high ? trv('installAnyway') : trv('install')}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            {trv('cancel')}
          </Button>
        </div>
      )}
    </div>
  );
}
