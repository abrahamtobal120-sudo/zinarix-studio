import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../../confirm';
import { api, toast } from '../../store';
import { t as ti } from '../../i18n';
import { Button, IconButton, Input, PanelState, Spinner } from '../../ui';
import { Icon } from '../Icon';
import {
  libName,
  type PioInstalledLibs,
  type PioLibrary,
  type PioProject,
} from '../../../shared/platformio';
import { th } from './hardwareStrings';

/**
 * Libraries of the chosen env (Fase 5A del plan de funciones): lib_deps of platformio.ini,
 * search in the PlatformIO registry and install / remove with `pio pkg` (it saves lib_deps,
 * so the AI and other editors see the same list).
 */

const errText = (e: unknown) =>
  String((e as Error)?.message ?? e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

export function LibrariesBox({
  project,
  env,
  onChanged,
}: {
  project: PioProject;
  env: string;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(() => localStorage.getItem('zs.hw.libsOpen') !== '0');
  const [libs, setLibs] = useState<PioInstalledLibs | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PioLibrary[] | null>(null);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // A failed read is an error with "Retry" (it used to stay on "Loading…" forever).
  const [libsError, setLibsError] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLibs(await api().pio.libraries(project.dir, env || null));
      setLibsError(null);
    } catch (e) {
      setLibs(null);
      setLibsError(errText(e));
    }
  }, [project.dir, env]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const search = async (p = 1) => {
    if (!query.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const r = await api().pio.searchLibraries(query.trim(), p);
      setResults(r.libraries);
      setPages(r.pages);
      setPage(p);
    } catch (e) {
      // Under the search box (old results would read as the answer), and as a toast.
      setResults(null);
      setSearchError(th('libSearchFail', { err: errText(e) }));
      toast(th('libSearchFail', { err: errText(e) }));
    } finally {
      setSearching(false);
    }
  };

  const change = async (spec: string, remove: boolean) => {
    if (
      remove &&
      !(await confirmDialog(th('libRemoveAsk', { lib: libName(spec) }), {
        okLabel: th('libRemove'),
        danger: true,
      }))
    )
      return;
    setBusy(spec);
    try {
      await api().pio.changeLibrary(project.dir, env || null, spec, remove);
      toast(
        remove
          ? th('libRemoved', { lib: libName(spec) })
          : th('libInstalled', { lib: libName(spec) }),
      );
      await load();
      onChanged();
    } catch (e) {
      toast(th('error', { err: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const has = (id: string) =>
    !!libs?.deps.some((d) => libName(d).toLowerCase() === id.toLowerCase());

  return (
    <div className="hw-section hw-libs">
      <Button
        variant="ghost"
        size="sm"
        className="hw-subtitle hw-fold"
        aria-expanded={open}
        start={<Icon name={open ? 'chevronDown' : 'chevron'} size={12} />}
        onClick={() => {
          setOpen(!open);
          localStorage.setItem('zs.hw.libsOpen', open ? '0' : '1');
        }}
      >
        <Icon name="package" size={13} /> {th('libs')}
        {libs && <span className="hw-dim"> ({libs.deps.length})</span>}
      </Button>
      {open && (
        <>
          {libsError !== null ? (
            <PanelState
              kind="error"
              message={th('libsFail')}
              detail={libsError}
              onRetry={() => void load()}
            />
          ) : !libs ? (
            <div className="hw-wait" role="status">
              <Spinner size="sm" />
              <span>{th('libsLoading')}</span>
            </div>
          ) : !libs.deps.length ? (
            <div className="hw-hint">{th('libsNone')}</div>
          ) : (
            <ul className="hw-liblist">
              {libs.deps.map((d) => {
                const name = libName(d);
                const got = libs.installed.find((x) =>
                  name.toLowerCase().endsWith(x.name.toLowerCase()),
                );
                return (
                  <li key={d}>
                    <span className="hw-libname" title={d}>
                      {name}
                    </span>
                    <span className="hw-dim">
                      {got?.version
                        ? `v${got.version}`
                        : d.includes('@')
                          ? d.slice(d.indexOf('@') + 1).trim()
                          : ''}
                    </span>
                    <IconButton
                      size="sm"
                      aria-label={`${th('libRemove')} ${name}`}
                      tooltip={th('libRemove')}
                      icon={<Icon name="x" size={12} />}
                      disabled={!!busy}
                      onClick={() => void change(d, true)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          {libs && libs.installed.length > libs.deps.length && (
            <div className="hw-dim">
              {th('libsDeps', { n: libs.installed.length - libs.deps.length })}
            </div>
          )}
          <form
            className="hw-libsearch"
            onSubmit={(e) => {
              e.preventDefault();
              void search(1);
            }}
          >
            <Input
              value={query}
              placeholder={th('libSearchPh')}
              aria-label={th('libSearchPh')}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button
              size="sm"
              type="submit"
              disabled={!query.trim()}
              loading={searching}
              start={<Icon name="search" size={12} />}
            >
              {th('libSearch')}
            </Button>
          </form>
          {searching && (
            <div className="hw-wait" role="status">
              <Spinner size="sm" />
              <span>{th('libSearching')}</span>
            </div>
          )}
          {searchError && !searching && (
            <div className="hw-hint hw-bad" role="alert">
              <Icon name="warning" size={12} />
              <span>{searchError}</span>
              <Button variant="ghost" size="sm" onClick={() => void search(page)}>
                {ti('panelRetry')}
              </Button>
            </div>
          )}
          {results && !searching && (
            <div className="hw-libresults" role="list">
              {!results.length && <div className="hw-dim">{th('libNoResults')}</div>}
              {results.map((l) => {
                const spec = `${l.id}@^${l.version}`;
                const installed = has(l.id);
                return (
                  <div className="hw-libres" role="listitem" key={l.id}>
                    <div className="hw-librow">
                      <span className="hw-libname" title={l.id}>
                        {l.name}
                      </span>
                      <span className="hw-dim">
                        {l.owner} · v{l.version}
                      </span>
                      <div className="spacer" />
                      {installed ? (
                        <span className="hw-libok">{th('libHave')}</span>
                      ) : (
                        <Button
                          size="sm"
                          disabled={!!busy}
                          onClick={() => void change(spec, false)}
                        >
                          {busy === spec ? th('libInstalling') : th('libInstall')}
                        </Button>
                      )}
                    </div>
                    {l.description && <div className="hw-libdesc">{l.description}</div>}
                  </div>
                );
              })}
              {pages > 1 && (
                <div className="hw-row-btns">
                  <IconButton
                    size="sm"
                    aria-label={th('libPrev')}
                    icon="‹"
                    disabled={page <= 1}
                    onClick={() => void search(page - 1)}
                  />
                  <span className="hw-dim">{th('libPage', { page, pages })}</span>
                  <IconButton
                    size="sm"
                    aria-label={th('libNext')}
                    icon="›"
                    disabled={page >= pages}
                    onClick={() => void search(page + 1)}
                  />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
