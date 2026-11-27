import { runCommand } from '../commands';
import { pressable } from '../a11y';
import { SpaceSwitcher } from './SpaceSwitcher';
import { t } from '../i18n';
import { formatUsd } from '../format';
import { Icon } from '../components/Icon';
import { PlanBadge } from '../components/Plan';
import { BridgeStatus } from '../components/BridgeStatus';
import { LspStatusItem } from '../components/LspStatusItem';
import { td } from '../i18nDebug';
import { useProblemCounts } from '../components/Problems';
import { useDebug } from '../debug';
import { api, getState, setState, useStore } from '../store';

function ProblemStatus() {
  const { errors, warnings } = useProblemCounts();
  return (
    <span
      className="status-item"
      title={td('probTitle')}
      aria-label={td('probCount', { e: errors, w: warnings })}
      {...pressable(() => setState({ panelOpen: true, panelView: 'problems' }))}
    >
      <span className={errors ? 'status-err' : ''}>⊗ {errors}</span>{' '}
      <span className={warnings ? 'status-warn' : ''}>
        <Icon name="warning" size={12} /> {warnings}
      </span>
    </span>
  );
}

function DebugStatus() {
  const state = useDebug((v) => v.state);
  const name = useDebug((v) => v.name);
  if (state === 'idle') return null;
  return (
    <span
      className="status-item status-debug"
      title={td('dbgTitle')}
      {...pressable(() => setState({ sidebar: 'debug' }))}
    >
      <Icon name="bug" size={13} /> {name ?? td('dbgTitle')}
    </span>
  );
}

/** Line and column of the cursor. On its own so that moving the cursor redraws only this. */
function CursorStatus() {
  const cursor = useStore((s) => s.cursor);
  return <span className="status-item">{t('ln', { l: cursor.line, c: cursor.column })}</span>;
}

export function StatusBar() {
  const workspace = useStore((s) => s.workspace);
  // Single values, not whole objects: the bar redraws only when one of them changes.
  const defaultModel = useStore((s) => s.settings.defaultModel);
  const todayUsd = useStore((s) => s.settings.todayUsd);
  const localOnly = useStore((s) => s.settings.localOnly);
  const active = useStore((s) => (s.active?.startsWith('::') ? null : s.active));
  const dirty = useStore((s) => s.tabs.filter((x) => x.dirty).length);
  const inlineCompletions = useStore((s) => s.prefs.inlineCompletions);
  const gitChanges = useStore((s) => s.gitChanges);
  const [provider, ...rest] = (defaultModel ?? '').split('/');
  return (
    <footer className="status-bar">
      <span className="status-item" {...pressable(() => void api().workspace.openDialog())}>
        <Icon name="folder" size={13} /> {workspace?.name ?? t('openFolder')}
      </span>
      <SpaceSwitcher />
      {workspace?.branch && (
        <span
          className="status-item"
          title={t('gitTitle')}
          {...pressable(() => setState({ sidebar: 'git' }))}
        >
          <Icon name="branch" size={13} /> {workspace.branch}
          {gitChanges > 0 ? ` · ${gitChanges}` : ''}
        </span>
      )}
      <ProblemStatus />
      <DebugStatus />
      <LspStatusItem />
      {dirty > 0 && (
        <span className="status-item" {...pressable(() => void runCommand('file.saveAll'))}>
          ● {dirty}
        </span>
      )}
      <span className="spacer" />
      {active && <CursorStatus />}
      {active && <span className="status-item">{getState().active?.split('.').pop()}</span>}
      {active && (
        <span
          className={`status-item ${inlineCompletions ? '' : 'off'}`}
          title={t('setInlineHint')}
          {...pressable(() => void runCommand('ai.toggleInline'))}
        >
          <Icon name="agent" size={13} /> {t('inlineShort')}
        </span>
      )}
      {localOnly && (
        <span className="status-item local" {...pressable(() => void runCommand('ai.toggleLocal'))}>
          <Icon name="lock" size={13} /> {t('localOnly')}
        </span>
      )}
      <BridgeStatus />
      <span
        className="status-item model"
        title={t('pickModel')}
        {...pressable(() => setState({ modal: { kind: 'models' } }))}
      >
        <Icon name="bolt" size={13} />{' '}
        {defaultModel ? `${provider} · ${rest.join('/')}` : t('noModel')}
      </span>
      <span
        className="status-item"
        title={t('usageTitle')}
        {...pressable(() => setState({ modal: { kind: 'usage' } }))}
      >
        <Icon name="chart" size={13} /> {formatUsd(todayUsd)} {t('today')}
      </span>
      <PlanBadge />
    </footer>
  );
}
