import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { DEV_BUNDLE_SECTIONS, type DevBundleSection } from '../../../shared/api';
import { announce } from '../../announce';
import { lang } from '../../i18n';
import { getLayout } from '../../layout/layoutStore';
import { api, toast } from '../../store';
import { Button, Checkbox, Modal, Spinner } from '../../ui';
import { Icon } from '../Icon';
import { openBundleText } from './bundleTab';
import { tdev, type KeyDev } from './devStrings';
import { lastPerf } from './perf';

/** "12,3 KB" / "1,2 MB" in the app's language. */
export function formatBytes(bytes: number): string {
  const nf = new Intl.NumberFormat(lang === 'en' ? 'en' : 'es', { maximumFractionDigits: 1 });
  if (bytes < 1024) return `${nf.format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${nf.format(bytes / 1024)} KB`;
  return `${nf.format(bytes / 1024 / 1024)} MB`;
}

type Preview = { kind: 'loading' } | { kind: 'ready'; bytes: number } | { kind: 'error' };

/**
 * Before the diagnostic bundle is saved (Rediseño F7.4.9, step 3): one checkbox per section,
 * "Incluir atajos", the size of the file as it would be now, "Ver contenido" (the JSON in a
 * read-only tab) and "Guardar…" (main asks where). Main builds it every time, so what is
 * previewed is what is saved: keys, mail and project paths already removed.
 */
export function BundleDialog({ onClose }: { onClose: () => void }) {
  const [chosen, setChosen] = useState<Set<DevBundleSection>>(() => new Set(DEV_BUNDLE_SECTIONS));
  const [keybindings, setKeybindings] = useState(true);
  const [preview, setPreview] = useState<Preview>({ kind: 'loading' });
  const [saveError, setSaveError] = useState(false);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const listId = useId();
  const sizeId = useId();

  const options = useCallback(
    (forPreview: boolean) => ({
      sections: DEV_BUNDLE_SECTIONS.filter((s) => chosen.has(s)),
      keybindings,
      ...(forPreview ? { preview: true } : {}),
      // What lives only in this window: the layout and the last "Rendimiento" measure.
      layout: JSON.parse(JSON.stringify(getLayout() ?? null)) as unknown,
      perf: JSON.parse(JSON.stringify(lastPerf() ?? null)) as unknown,
    }),
    [chosen, keybindings],
  );

  const measure = useCallback(async () => {
    const n = ++asked.current;
    setPreview({ kind: 'loading' });
    try {
      const r = await api().dev.exportBundle(options(true));
      if (n === asked.current) setPreview({ kind: 'ready', bytes: r.bytes });
    } catch {
      if (n === asked.current) setPreview({ kind: 'error' });
    }
  }, [options]);

  useEffect(() => {
    void measure();
  }, [measure]);

  const toggle = (s: DevBundleSection, on: boolean) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (on) next.add(s);
      else next.delete(s);
      return next;
    });

  const none = chosen.size === 0;

  const view = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api().dev.exportBundle(options(true));
      onClose();
      await openBundleText(r.text ?? '');
      announce(tdev('dbOpened'));
    } catch {
      setPreview({ kind: 'error' });
      announce(tdev('dbPrepareError'), { urgent: true });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (busy || none) return;
    setBusy(true);
    setSaveError(false);
    try {
      const r = await api().dev.exportBundle(options(false));
      if (!r.path) return; // cancelled: the dialog stays
      const msg = tdev('dbSaved', { path: r.path });
      toast(msg);
      announce(msg);
      onClose();
    } catch {
      setSaveError(true);
      announce(tdev('dbSaveError'), { urgent: true });
    } finally {
      setBusy(false);
    }
  };

  let size;
  if (none) size = <span>{tdev('dbNone')}</span>;
  else if (preview.kind === 'loading')
    size = (
      <span className="dev-bundle-sizing">
        <Spinner size="sm" />
        {tdev('dbSizing')}
      </span>
    );
  else if (preview.kind === 'error')
    size = (
      <span className="dev-bundle-error">
        <Icon name="warning" size={14} />
        {tdev('dbPrepareError')}
        <Button size="sm" variant="secondary" onClick={() => void measure()}>
          {tdev('dbRetry')}
        </Button>
      </span>
    );
  else size = <span>{tdev('dbSize', { size: formatBytes(preview.bytes) })}</span>;

  return (
    <Modal
      onClose={onClose}
      size="md"
      className="dev-bundle"
      title={tdev('dbDialogTitle')}
      description={tdev('dbDialogHint')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tdev('dbCancel')}
          </Button>
          <Button
            variant="secondary"
            disabled={none || busy}
            start={<Icon name="file" size={14} />}
            onClick={() => void view()}
          >
            {tdev('dbView')}
          </Button>
          <Button
            variant="primary"
            disabled={none || busy}
            aria-describedby={sizeId}
            start={<Icon name="download" size={14} />}
            onClick={() => void save()}
          >
            {tdev('dbSave')}
          </Button>
        </>
      }
    >
      <fieldset className="dev-bundle-sections" aria-describedby={sizeId}>
        <legend id={listId}>{tdev('dbSections')}</legend>
        {DEV_BUNDLE_SECTIONS.map((s) => (
          <div key={s} className="dev-bundle-section" data-section={s}>
            <Checkbox
              checked={chosen.has(s)}
              onCheckedChange={(on) => toggle(s, on)}
              label={tdev(`dbSec_${s}` as KeyDev)}
            />
            {s === 'prefs' && (
              <Checkbox
                className="dev-bundle-sub"
                checked={keybindings}
                disabled={!chosen.has('prefs')}
                onCheckedChange={setKeybindings}
                label={tdev('dbKeybindings')}
              />
            )}
          </div>
        ))}
      </fieldset>
      <p id={sizeId} className="dev-bundle-size" role="status">
        {size}
      </p>
      <p className="dev-tools-hint">{tdev('dbNever')}</p>
      {saveError && (
        <p className="dev-tools-error" role="alert">
          <Icon name="warning" size={14} />
          {tdev('dbSaveError')}
        </p>
      )}
    </Modal>
  );
}
