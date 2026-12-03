import { useState } from 'react';
import { confirmDialog } from '../../confirm';
import { errText } from '../../errText';
import { api, toast } from '../../store';
import { Button, Field, Input } from '../../ui';
import { Icon } from '../Icon';
import { tbk } from './backupStrings';

const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Settings → Respaldo: everything the app keeps, in one encrypted file, and back. */
export function BackupSection() {
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [importPass, setImportPass] = useState('');
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);

  const doExport = async () => {
    if (pass.length < 8) return toast(tbk('passShort'));
    if (pass !== pass2) return toast(tbk('passMismatch'));
    setBusy('export');
    try {
      const r = await api().app.exportBackup(pass);
      if (!r) return;
      setPass('');
      setPass2('');
      toast(
        tbk('exported', {
          files: r.summary.files,
          secrets: r.summary.secrets,
          size: size(r.summary.bytes),
        }),
      );
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const doImport = async () => {
    if (importPass.length < 8) return toast(tbk('passShort'));
    if (!(await confirmDialog(tbk('importConfirm'), { danger: true }))) return;
    setBusy('import');
    try {
      const s = await api().app.importBackup(importPass);
      if (!s) return;
      setImportPass('');
      const restart = await confirmDialog(
        tbk('restartConfirm', {
          date: new Date(s.createdAt).toLocaleString(),
          files: s.files,
          secrets: s.secrets,
        }),
        { okLabel: tbk('restartNow') },
      );
      if (restart) void api().app.relaunch();
      else toast(tbk('restartLater'));
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <h3>{tbk('title')}</h3>
      <p className="dim small">{tbk('lead')}</p>
      <p className="settings-hint">
        <Icon name="lock" size={12} /> {tbk('secretNote')}
      </p>

      <div className="phone-card">
        <h4>{tbk('exportTitle')}</h4>
        <Field label={tbk('pass')}>
          <Input
            type="password"
            autoComplete="new-password"
            value={pass}
            disabled={!!busy}
            onChange={(e) => setPass(e.target.value)}
          />
        </Field>
        <Field label={tbk('passAgain')} hint={tbk('passHint')}>
          <Input
            type="password"
            autoComplete="new-password"
            value={pass2}
            disabled={!!busy}
            onChange={(e) => setPass2(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void doExport();
            }}
          />
        </Field>
        <Button
          variant="primary"
          start={<Icon name="download" size={13} />}
          loading={busy === 'export'}
          disabled={!!busy || !pass}
          onClick={() => void doExport()}
        >
          {busy === 'export' ? tbk('exporting') : tbk('exportButton')}
        </Button>
        <p className="settings-hint">{tbk('leftOut')}</p>
      </div>

      <div className="phone-card">
        <h4>{tbk('importTitle')}</h4>
        <p className="dim small">{tbk('importHint')}</p>
        <Field label={tbk('importPass')}>
          <Input
            type="password"
            autoComplete="current-password"
            value={importPass}
            disabled={!!busy}
            onChange={(e) => setImportPass(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void doImport();
            }}
          />
        </Field>
        <Button
          start={<Icon name="inbox" size={13} />}
          loading={busy === 'import'}
          disabled={!!busy || !importPass}
          onClick={() => void doImport()}
        >
          {busy === 'import' ? tbk('importing') : tbk('importButton')}
        </Button>
      </div>
    </>
  );
}
