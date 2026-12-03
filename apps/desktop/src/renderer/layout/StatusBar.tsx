import { useLayoutEffect, useRef } from 'react';
import { commands, runCommand } from '../commands';
import { SpaceSwitcher } from './SpaceSwitcher';
import { t } from '../i18n';
import { formatUsd } from '../format';
import { Icon, type IconName } from '../components/Icon';
import { PlanBadge } from '../components/Plan';
import { BridgeStatus } from '../components/BridgeStatus';
import { LspStatusItem } from '../components/LspStatusItem';
import { AgentsPendingStatus } from '../components/agents/AgentsPendingStatus';
import { td } from '../i18nDebug';
import { useProblemCounts } from '../components/Problems';
import { useDebug } from '../debug';
import { api, getState, setState, useStore } from '../store';
import { Button, Tooltip } from '../ui';
import { useToolbarRoving } from './useToolbarRoving';
import { VersionStatus } from './VersionStatus';
import { tl } from './i18nLayout';

/** Every item of the bar, ours or drawn by another component (popover triggers, the plan). */
const ITEM = '.status-item';
/**
 * Items hidden first when the bar runs out of room (data-prio 1 goes first): file extension,
 * inline completions, today's spend, workspace. Folder, branch, problems and model never hide.
 */
const MAX_HIDE = 4;

/** "2 errors, 1 warning": what a screen reader says for the problem counters. */
function problemsText(errors: number, warnings: number): string {
  const e = errors === 1 ? t('sbError1') : t('sbErrorN', { n: errors });
  const w = warnings === 1 ? t('sbWarning1') : t('sbWarningN', { n: warnings });
  return `${e}, ${w}`;
}

function ProblemStatus() {
  const { errors, warnings } = useProblemCounts();
  return (
    <Tooltip content={td('probTitle')}>
      <Button
        variant="ghost"
        size="sm"
        className="status-item"
        aria-label={problemsText(errors, warnings)}
        onClick={() => setState({ panelOpen: true, panelView: 'problems' })}
      >
        <span className={errors ? 'status-err' : ''}>
          <Icon name="x" size={12} /> {errors}
        </span>{' '}
        <span className={warnings ? 'status-warn' : ''}>
          <Icon name="warning" size={12} /> {warnings}
        </span>
      </Button>
    </Tooltip>
  );
}

function DebugStatus() {
  const state = useDebug((v) => v.state);
  const name = useDebug((v) => v.name);
  if (state === 'idle') return null;
  return (
    <Tooltip content={td('dbgTitle')}>
      <Button
        variant="ghost"
        size="sm"
        className="status-item status-debug"
        start={<Icon name="bug" size={13} />}
        onClick={() => setState({ sidebar: 'debug' })}
      >
        {name ?? td('dbgTitle')}
      </Button>
    </Tooltip>
  );
}

/** Line and column of the cursor. On its own so that moving the cursor redraws only this. */
function CursorStatus() {
  const cursor = useStore((s) => s.cursor);
  return <span className="status-text">{t('ln', { l: cursor.line, c: cursor.column })}</span>;
}

/**
 * Two named toolbars ("Project" on the left, "Editor and AI" on the right), each one Tab stop
 * with ←/→ between its items. When the window narrows, the low-priority items hide (MAX_HIDE).
 */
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
  const footer = useRef<HTMLElement>(null);
  const shown = (el: HTMLElement) => {
    const slot = el.closest<HTMLElement>('[data-prio]');
    return !slot || Number(slot.dataset.prio) > Number(footer.current?.dataset.hide ?? 0);
  };
  const left = useToolbarRoving(ITEM, shown);
  const right = useToolbarRoving(ITEM, shown);
  const leftRef = left.ref;
  const rightRef = right.ref;
  const refreshLeft = left.refresh;
  const refreshRight = right.refresh;

  // Hides the low-priority items one by one until both groups fit. The groups never shrink,
  // so their widths are what they need; popovers are absolutely placed and do not count.
  useLayoutEffect(() => {
    const bar = footer.current;
    if (!bar) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      const need = () => (leftRef.current?.offsetWidth ?? 0) + (rightRef.current?.offsetWidth ?? 0);
      let hide = 0;
      bar.dataset.hide = '0';
      delete bar.dataset.tight;
      while (hide < MAX_HIDE && need() > bar.clientWidth) bar.dataset.hide = String(++hide);
      // F6.3.2: what never hides still does not fit (large text): the items shorten with "…".
      if (need() > bar.clientWidth) bar.dataset.tight = '';
      refreshLeft();
      refreshRight();
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    ro?.observe(bar);
    // A longer model name or a new item can make the bar overflow without a resize.
    const mo = new MutationObserver(later);
    mo.observe(bar, { childList: true, subtree: true, characterData: true });
    return () => {
      ro?.disconnect();
      mo.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [leftRef, rightRef, refreshLeft, refreshRight]);

  const labelOf = (id: string) => commands().find((c) => c.id === id)?.label;
  const item = (
    key: string,
    tip: string | undefined,
    icon: IconName | null,
    text: string,
    run: () => void,
    extra: { className?: string; prio?: number; label?: string } = {},
  ) => (
    <Tooltip key={key} content={tip}>
      <Button
        variant="ghost"
        size="sm"
        className={`status-item${extra.className ? ` ${extra.className}` : ''}`}
        data-prio={extra.prio}
        aria-label={extra.label}
        start={icon ? <Icon name={icon} size={13} /> : undefined}
        onClick={run}
      >
        {text}
      </Button>
    </Tooltip>
  );
  return (
    <footer className="status-bar" ref={footer} aria-label={tl('lyStatusBar')}>
      <div
        ref={left.ref}
        className="status-group"
        role="toolbar"
        aria-label={t('sbProject')}
        onKeyDown={left.onKeyDown}
      >
        {item(
          'folder',
          workspace ? t('openFolder') : undefined,
          'folder',
          workspace?.name ?? t('openFolder'),
          () => void api().workspace.openDialog(),
        )}
        <span className="status-slot" data-prio={4}>
          <SpaceSwitcher />
        </span>
        {workspace?.branch &&
          item(
            'branch',
            t('gitTitle'),
            'branch',
            `${workspace.branch}${gitChanges > 0 ? ` · ${gitChanges}` : ''}`,
            () => setState({ sidebar: 'git' }),
          )}
        <ProblemStatus />
        <DebugStatus />
        <LspStatusItem />
        {dirty > 0 &&
          item(
            'dirty',
            labelOf('file.saveAll'),
            null,
            `● ${dirty}`,
            () => void runCommand('file.saveAll'),
            {
              label: t('sbUnsaved', { n: dirty }),
            },
          )}
      </div>
      <span className="spacer" />
      <div
        ref={right.ref}
        className="status-group"
        role="toolbar"
        aria-label={t('sbEditorAi')}
        onKeyDown={right.onKeyDown}
      >
        {active && <CursorStatus />}
        {active && (
          <span className="status-text" data-prio={1}>
            {getState().active?.split('.').pop()}
          </span>
        )}
        {active &&
          item(
            'inline',
            t('setInlineHint'),
            'agent',
            t('inlineShort'),
            () => void runCommand('ai.toggleInline'),
            { className: inlineCompletions ? '' : 'off', prio: 2 },
          )}
        {localOnly &&
          item(
            'local',
            labelOf('ai.toggleLocal'),
            'lock',
            t('localOnly'),
            () => void runCommand('ai.toggleLocal'),
            {
              className: 'local',
            },
          )}
        <AgentsPendingStatus />
        <BridgeStatus />
        {item(
          'model',
          t('pickModel'),
          'bolt',
          defaultModel ? `${provider} · ${rest.join('/')}` : t('noModel'),
          () => setState({ modal: { kind: 'models' } }),
          { className: 'model' },
        )}
        {item(
          'usage',
          t('usageTitle'),
          'chart',
          `${formatUsd(todayUsd)} ${t('today')}`,
          () => setState({ modal: { kind: 'usage' } }),
          { prio: 3 },
        )}
        <PlanBadge />
        <VersionStatus />
      </div>
    </footer>
  );
}
