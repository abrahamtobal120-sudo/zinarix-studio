import { useCallback, useEffect, useState } from 'react';
import type { BrowserCookieInfo, BrowserSourceView } from '../../shared/api';
import { confirmDialog } from '../confirm';
import { t } from '../i18n';
import { api, toast } from '../store';
import { Button, PanelState } from '../ui';
import { Icon } from './Icon';

/** Tells every open view (the browser's start page) that the cookies changed. */
const CHANGED = 'zx-browser-cookies';
export const onCookiesChanged = (fn: () => void): (() => void) => {
  window.addEventListener(CHANGED, fn);
  return () => window.removeEventListener(CHANGED, fn);
};

/** What an import or a deletion did, in words: shown in the toast and next to its button. */
export interface BrowserActionResult {
  ok: boolean;
  text: string;
}

function errText(e: unknown): string {
  return e instanceof Error
    ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : String(e);
}

/** Toasts the result and hands it back (for the line next to the button). */
function report(r: BrowserActionResult): BrowserActionResult {
  toast(r.text);
  return r;
}

/**
 * Asks for a cookie export and loads it in the built-in browser. Null when the user closed the
 * file dialog; otherwise what came in (also toasted).
 */
export async function importCookies(): Promise<BrowserActionResult | null> {
  try {
    const r = await api().browser.importCookies();
    if (!r) return null;
    if (r.imported === 0) return report({ ok: false, text: t('browserCookiesNone') });
    const extra = r.skipped ? ' ' + t('browserCookiesSkipped', { n: r.skipped }) : '';
    window.dispatchEvent(new Event(CHANGED));
    return report({
      ok: true,
      text: t('browserCookiesDone', { n: r.imported, sites: r.sites }) + extra,
    });
  } catch (e) {
    const msg = errText(e);
    return report({
      ok: false,
      text: /not-cookies|too-big/.test(msg) ? t('browserCookiesBad') : msg,
    });
  }
}

/** Reads cookies straight from an installed browser; reports what came in and what didn't. */
export async function importFromBrowser(src: BrowserSourceView): Promise<BrowserActionResult> {
  try {
    const r = await api().browser.importFromBrowser(src.id);
    const blocked =
      r.appBoundBlocked > 0
        ? t('browserCookiesAppBound', { n: r.appBoundBlocked, name: src.name })
        : '';
    if (r.imported === 0) {
      const why = r.locked
        ? t('browserCookiesLocked', { name: src.name })
        : blocked || t('browserCookiesDirectNone', { name: src.name });
      if (blocked && r.locked) toast(blocked);
      return report({ ok: false, text: why });
    }
    if (blocked) toast(blocked);
    const extra = r.skipped ? ' ' + t('browserCookiesSkipped', { n: r.skipped }) : '';
    window.dispatchEvent(new Event(CHANGED));
    return report({
      ok: true,
      text: t('browserCookiesDone', { n: r.imported, sites: r.sites }) + extra,
    });
  } catch (e) {
    return report({ ok: false, text: errText(e) });
  }
}

/** Installed browsers whose cookies can be read straight (empty while loading / none). */
export function useBrowserSources(): {
  sources: BrowserSourceView[];
  error: string | null;
  retry: () => void;
} {
  const [sources, setSources] = useState<BrowserSourceView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api()
      .browser.browserSources()
      .then((v) => {
        setSources(v);
        setError(null);
      })
      .catch((e: unknown) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);
  return { sources, error, retry: load };
}

/** Cookie status of the built-in browser (null while loading), a reload, and the last failure. */
export function useCookieInfo(): [BrowserCookieInfo | null, () => void, string | null] {
  const [info, setInfo] = useState<BrowserCookieInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api()
      .browser.cookieInfo()
      .then((v) => {
        setInfo(v);
        setError(null);
      })
      .catch((e: unknown) => setError(errText(e)));
  }, []);
  useEffect(() => {
    load();
    return onCookiesChanged(load);
  }, [load]);
  return [info, load, error];
}

/** The outcome of the last action of a block, next to its buttons (a failure is an alert). */
function ResultLine({ result }: { result: BrowserActionResult | null }) {
  return (
    <p
      className={`browser-settings-result ${result && !result.ok ? 'is-error' : ''}`}
      role={result && !result.ok ? 'alert' : 'status'}
    >
      {result && (
        <>
          <Icon name={result.ok ? 'check' : 'warning'} size={13} /> {result.text}
        </>
      )}
    </p>
  );
}

/** Settings → Navegador: cookie import, cookie status and browsing data. */
export function BrowserSection() {
  const [info, reloadInfo, infoError] = useCookieInfo();
  const { sources, error: sourcesError, retry: retrySources } = useBrowserSources();
  const [busy, setBusy] = useState(false);
  const [cookieResult, setCookieResult] = useState<BrowserActionResult | null>(null);
  const [directResult, setDirectResult] = useState<BrowserActionResult | null>(null);
  const [dataResult, setDataResult] = useState<BrowserActionResult | null>(null);

  const run = async (
    fn: () => Promise<BrowserActionResult | null>,
    show: (r: BrowserActionResult) => void,
  ) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r) show(r);
    } finally {
      setBusy(false);
    }
  };

  const clear = async (): Promise<BrowserActionResult | null> => {
    const ok = await confirmDialog(t('browserCookiesClearConfirm'), {
      danger: true,
      okLabel: t('browserCookiesClear'),
    });
    if (!ok) return null;
    try {
      await api().browser.clearCookies();
    } catch (e) {
      return report({ ok: false, text: errText(e) });
    }
    window.dispatchEvent(new Event(CHANGED));
    return report({ ok: true, text: t('browserCookiesCleared') });
  };

  const clearHistory = async (): Promise<BrowserActionResult | null> => {
    const ok = await confirmDialog(t('browserHistoryClearConfirm'), {
      danger: true,
      okLabel: t('browserHistoryClear'),
    });
    if (!ok) return null;
    try {
      await api().browser.forget(null);
    } catch (e) {
      return report({ ok: false, text: errText(e) });
    }
    return report({ ok: true, text: t('browserHistoryCleared') });
  };

  return (
    <>
      <h3>{t('browserCookiesTitle')}</h3>
      <p className="dim small">{t('browserCookiesHint')}</p>
      <div className="phone-card">
        {infoError !== null && !info ? (
          <PanelState
            kind="error"
            message={t('browserCookieInfoError')}
            detail={infoError}
            onRetry={reloadInfo}
          />
        ) : (
          <>
            <p>
              <Icon name="key" size={14} />{' '}
              {info ? t('browserCookiesStatus', { n: info.count }) : '…'}
            </p>
            <p className="dim small">
              {info?.importedAt
                ? t('browserCookiesLast', {
                    date: new Date(info.importedAt).toLocaleString(),
                    n: info.imported,
                  })
                : t('browserCookiesNever')}
            </p>
          </>
        )}
        <div className="knowledge-add">
          <Button
            variant="primary"
            disabled={busy}
            start={<Icon name="download" size={14} />}
            onClick={() => void run(importCookies, setCookieResult)}
          >
            {info?.importedAt ? t('browserCookiesImportAgain') : t('browserCookiesImport')}
          </Button>
          <Button
            disabled={busy || !info?.count}
            start={<Icon name="trash" size={14} />}
            onClick={() => void run(clear, setCookieResult)}
          >
            {t('browserCookiesClear')}
          </Button>
        </div>
        <ResultLine result={cookieResult} />
      </div>

      {sourcesError !== null ? (
        <>
          <h3>{t('browserCookiesDirectTitle')}</h3>
          <PanelState
            kind="error"
            message={t('browserSourcesError')}
            detail={sourcesError}
            onRetry={retrySources}
          />
        </>
      ) : (
        sources.length > 0 && (
          <>
            <h3>{t('browserCookiesDirectTitle')}</h3>
            <p className="dim small">{t('browserCookiesDirectHint')}</p>
            <div className="knowledge-add">
              {sources.map((s) => (
                <Button
                  key={s.id}
                  disabled={busy}
                  start={<Icon name="download" size={14} />}
                  onClick={() => void run(() => importFromBrowser(s), setDirectResult)}
                >
                  {t('browserCookiesFrom', { name: s.name })}
                </Button>
              ))}
            </div>
            <ResultLine result={directResult} />
          </>
        )
      )}

      <h3>{t('browserDataTitle')}</h3>
      <p className="dim small">{t('browserDataHint')}</p>
      <div className="knowledge-add">
        <Button
          disabled={busy}
          start={<Icon name="trash" size={14} />}
          onClick={() => void run(clearHistory, setDataResult)}
        >
          {t('browserHistoryClear')}
        </Button>
      </div>
      <ResultLine result={dataResult} />
    </>
  );
}
