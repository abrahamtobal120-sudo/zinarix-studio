import { useCallback, useEffect, useState } from 'react';
import { openLink } from '../../links';
import { api, openFile, toast, useStore } from '../../store';
import { errText } from '../../errText';
import { lang, t as ti } from '../../i18n';
import { Button, Field, IconButton, Input, PanelState, Select } from '../../ui';
import { askInChat } from '../Chat';
import { Icon } from '../Icon';
import { CAD_TEMPLATES, isMeshPath, type CadEnginesView } from '../../../shared/cad';
import { isCadQuery } from '../../../shared/cadquery';
import { tc } from './cadStrings';
import { PrintersBox } from './Printers';
import './cad.css';

/** Fase 7 (plan de funciones): the CAD side panel (Más → CAD 3D). */
export function CadPanel() {
  const workspace = useStore((s) => s.workspace);
  const [engines, setEngines] = useState<CadEnginesView | null>(null);
  const [files, setFiles] = useState<{ scad: string[]; mesh: string[] }>({ scad: [], mesh: [] });
  const [tpl, setTpl] = useState(CAD_TEMPLATES[0]!.id);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const [enginesError, setEnginesError] = useState<string | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    try {
      setEngines(await api().cad.engines(refresh));
      setEnginesError(null);
    } catch (e) {
      // A failed probe is an error, not "no engine installed".
      setEngines(null);
      setEnginesError(errText(e));
    }
  }, []);

  const loadFiles = useCallback(async () => {
    if (!workspace) return setFiles({ scad: [], mesh: [] });
    let all: string[];
    try {
      all = await api().workspace.listFiles();
      setFilesError(null);
    } catch (e) {
      setFiles({ scad: [], mesh: [] });
      setFilesError(errText(e));
      return;
    }
    // Subfase 0C.6: .py files that import CadQuery are models too (only the first 150 .py
    // files are read, outside dependency folders).
    const pys = all
      .filter((f) => /\.py$/i.test(f) && !/(^|\/)(\.?venv|env|site-packages|__pycache__)\//.test(f))
      .slice(0, 150);
    const cq = (
      await Promise.all(
        pys.map(async (f) => {
          const r = await api()
            .workspace.readFile(f)
            .catch(() => null);
          return r && !r.binary && !r.tooLarge && isCadQuery(r.content) ? f : null;
        }),
      )
    ).filter((f): f is string => !!f);
    setFiles({
      scad: [...all.filter((f) => /\.scad$/i.test(f)), ...cq].slice(0, 200),
      mesh: all.filter((f) => isMeshPath(f) || /\.(gcode|gco)$/i.test(f)).slice(0, 200),
    });
  }, [workspace]);

  useEffect(() => void load(), [load]);
  useEffect(() => void loadFiles(), [loadFiles]);

  const isCq = tpl === 'cadquery';
  const ext = isCq ? '.py' : '.scad';
  const label = (t: (typeof CAD_TEMPLATES)[number]) => (lang === 'en' ? t.en : t.es);

  const create = async () => {
    setBusy(true);
    try {
      const fileName = (name.trim() || `modelos/${tpl}`).replace(/\.(scad|py)$/i, '');
      const p = await api().cad.create(tpl, fileName);
      setName('');
      await loadFiles();
      await openFile(p);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const pick = async () => {
    const r = await api()
      .cad.pickNative()
      .catch(() => null);
    if (r) setEngines(r);
    else toast(tc('notScad'));
  };

  const pickPython = async () => {
    const r = await api()
      .cad.pickPython()
      .catch(() => null);
    if (r) setEngines(r);
    else toast(tc('cqPickBad'));
  };

  return (
    <div className="explorer cad-panel">
      <div className="sidebar-title">
        <span className="panel-title">{tc('title')}</span>
        <span className="sidebar-actions">
          <IconButton
            aria-label={tc('recheck')}
            icon={<Icon name="refresh" size={15} />}
            onClick={() => (void load(true), void loadFiles())}
          />
        </span>
      </div>
      <div className="cad-panel-body">
        {enginesError !== null ? (
          <PanelState
            kind="error"
            message={ti('panelLoadFailed')}
            detail={enginesError}
            onRetry={() => void load(true)}
          />
        ) : !engines ? (
          <PanelState kind="loading" label={tc('loading')} />
        ) : (
          <section className="cad-card">
            <div className={`cad-engine ${engines.native || engines.builtin ? 'ok' : 'bad'}`}>
              <Icon name="compass" />
              <span>
                {engines.native
                  ? tc(engines.native.manifold ? 'engineNativeFast' : 'engineNative', {
                      v: engines.native.version,
                    })
                  : engines.builtin
                    ? tc('engineBuiltin')
                    : tc('engineNone')}
              </span>
            </div>
            {!engines.native && <p className="cad-hint">{tc('engineBuiltinHint')}</p>}
            <div className="cad-row-btns">
              {!engines.native && (
                <Button size="sm" onClick={() => openLink('https://openscad.org/downloads.html')}>
                  {tc('download')}
                </Button>
              )}
              <Button size="sm" onClick={() => void pick()}>
                {tc('pick')}
              </Button>
            </div>
            {/* Subfase 0C.6: CadQuery (Python) models. */}
            <div className={`cad-engine ${engines.cadquery ? 'ok' : 'bad'}`}>
              <Icon name="code" />
              <span>
                {engines.cadquery
                  ? tc('cqFound', { v: engines.cadquery.version, py: engines.cadquery.python })
                  : tc('cqNone')}
              </span>
            </div>
            {!engines.cadquery && <p className="cad-hint">{tc('cqInstall')}</p>}
            <div className="cad-row-btns">
              <Button size="sm" onClick={() => void pickPython()}>
                {tc('cqPick')}
              </Button>
              {!engines.cadquery && (
                <Button size="sm" onClick={() => void load(true)}>
                  {tc('cqRescan')}
                </Button>
              )}
            </div>
            <p className="cad-hint">
              {engines.blender ? tc('blender', { v: engines.blender }) : tc('noBlender')}
            </p>
          </section>
        )}
        {!workspace ? (
          <PanelState kind="empty" icon={<Icon name="folder" />} title={tc('noFolder')} />
        ) : (
          <>
            <section className="cad-card">
              <h3 className="cad-h">{tc('newModel')}</h3>
              <Field label={tc('template')} className="cad-field">
                <Select
                  value={tpl}
                  onChange={(e) => setTpl(e.target.value)}
                  options={[
                    ...CAD_TEMPLATES.map((t) => ({ value: t.id, label: label(t) })),
                    { value: 'cadquery', label: tc('cqNew') },
                  ]}
                />
              </Field>
              <Field label={tc('fileName')} className="cad-field">
                <Input
                  value={name}
                  placeholder={`modelos/${tpl}${ext}`}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void create()}
                />
              </Field>
              <div className="cad-row-btns">
                <Button variant="primary" size="sm" loading={busy} onClick={() => void create()}>
                  {tc('create')}
                </Button>
                <Button
                  size="sm"
                  start={<Icon name="message" size={13} />}
                  onClick={() => askInChat(tc('askAiPrompt'))}
                >
                  {tc('askAi')}
                </Button>
              </div>
              <p className="cad-hint">{tc('howTo')}</p>
            </section>
            <section className="cad-card">
              <h3 className="cad-h">{tc('models')}</h3>
              {files.scad.length ? (
                <ul className="cad-files">
                  {files.scad.map((f) => (
                    <li key={f}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="cad-file"
                        start={<Icon name="compass" />}
                        onClick={() => void openFile(f)}
                      >
                        {f}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : filesError !== null ? (
                <PanelState
                  kind="error"
                  message={ti('panelLoadFailed')}
                  detail={filesError}
                  onRetry={() => void loadFiles()}
                />
              ) : (
                <PanelState kind="empty" icon={<Icon name="compass" />} title={tc('noModels')} />
              )}
            </section>
            {files.mesh.length > 0 && (
              <section className="cad-card">
                <h3 className="cad-h">{tc('meshes')}</h3>
                <ul className="cad-files">
                  {files.mesh.map((f) => (
                    <li key={f}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="cad-file"
                        start={<Icon name={/\.(gcode|gco)$/i.test(f) ? 'layers' : 'cube'} />}
                        onClick={() => void openFile(f)}
                      >
                        {f}
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        <PrintersBox />
      </div>
    </div>
  );
}
