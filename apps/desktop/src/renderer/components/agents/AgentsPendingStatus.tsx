import { useEffect, useState } from 'react';
import { api, openAgentsTab } from '../../store';
import { Button, Tooltip } from '../../ui';
import { Icon } from '../Icon';
import { tab as ta } from './agentsBoardStrings';

/**
 * Fase 1.1d: the status bar counter of approvals waiting on the agents board, from every
 * window (main sends the count when it changes). Hidden at 0; a click opens the board, where
 * they are answered without opening each chat.
 */
export function AgentsPendingStatus() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let on = true;
    let heard = false;
    const off = api().on((ev) => {
      if (ev.type !== 'agents:pending') return;
      heard = true;
      setN(ev.n);
    });
    // Promise.resolve: test doubles of window.omni may lack `agents`.
    Promise.resolve()
      .then(() => api().agents.pending())
      .then((v) => on && !heard && setN(v))
      .catch(() => undefined);
    return () => {
      on = false;
      off();
    };
  }, []);
  if (!n) return null;
  return (
    <Tooltip content={ta('openBoard')}>
      <Button
        variant="ghost"
        size="sm"
        className="status-item status-agents"
        aria-label={ta('pending', { n })}
        start={<Icon name="bot" size={13} />}
        onClick={openAgentsTab}
      >
        <span className="status-warn">{n}</span>
      </Button>
    </Tooltip>
  );
}
