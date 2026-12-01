import { useEffect, useState } from 'react';
import type { AboutInfo } from '../../shared/api';
import { runCommand } from '../commands';
import { channelText, tab } from '../components/settings/aboutStrings';
import { api, useStore } from '../store';
import { Button, Tooltip } from '../ui';

/** `app:about` once per window: the version and channel do not change while it runs. */
let about: Promise<AboutInfo> | null = null;
function readAbout(): Promise<AboutInfo> {
  about ??= api()
    .app.about()
    .catch((e: unknown) => {
      about = null; // the next mount tries again
      throw e;
    });
  return about;
}

/** Tests start each case with a fresh window. */
export function resetVersionStatus(): void {
  about = null;
}

/**
 * Rediseño F7.2.2: "v0.7.0" at the end of the status bar when `prefs.showVersionInStatusBar` is
 * on, with a dot when the channel is not `stable`. A click opens Settings → About.
 */
export function VersionStatus() {
  const on = useStore((s) => s.prefs.showVersionInStatusBar);
  const [info, setInfo] = useState<Pick<AboutInfo, 'version' | 'channel'> | null>(null);
  useEffect(() => {
    if (!on || info) return;
    let live = true;
    readAbout().then(
      (a) => live && setInfo({ version: a.version, channel: a.channel }),
      () => undefined, // no version to show: the item stays away
    );
    return () => {
      live = false;
    };
  }, [on, info]);
  if (!on || !info) return null;
  const stable = info.channel === 'stable';
  const name = stable
    ? tab('statusVersion', { version: info.version })
    : tab('statusVersionChannel', { version: info.version, channel: channelText(info.channel) });
  return (
    <Tooltip content={tab('cmdOpen')}>
      <Button
        variant="ghost"
        size="sm"
        className="status-item status-version"
        aria-label={name}
        onClick={() => void runCommand('help.about')}
      >
        v{info.version}
        {!stable && (
          <span className="status-version-dot" aria-hidden="true">
            {' •'}
          </span>
        )}
      </Button>
    </Tooltip>
  );
}
