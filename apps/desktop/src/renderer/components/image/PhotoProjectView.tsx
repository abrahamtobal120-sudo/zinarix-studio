import { useEffect, useState } from 'react';
import { parsePhotoProject, type PhotoProject } from '../../../shared/imageEdit';
import { closeTab } from '../../store';
import { PanelState } from '../../ui';
import { ImageEditor } from './ImageEditor';
import { ti } from './imageStrings';
import { fromB64, readAll } from './photoIo';

/** Fase 1D: a .zimg project opens straight in the photo editor, with its layers. */
export function PhotoProjectView({ path }: { path: string }) {
  const [state, setState] = useState<
    { project: PhotoProject; url: string } | { error: string } | null
  >(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let made: string | null = null;
    let alive = true;
    setState(null);
    void (async () => {
      try {
        const project = parsePhotoProject(new TextDecoder().decode(await readAll(path)));
        made = URL.createObjectURL(new Blob([fromB64(project.base.png)], { type: 'image/png' }));
        if (alive) setState({ project, url: made });
      } catch (e) {
        if (alive) setState({ error: ti('projectBroken', { err: (e as Error).message ?? e }) });
      }
    })();
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [path, rev]);
  if (!state) return <PanelState kind="loading" label={ti('loading')} />;
  if ('error' in state)
    return <PanelState kind="error" message={state.error} onRetry={() => setRev((r) => r + 1)} />;
  return (
    <div className="viewer-pane">
      <ImageEditor
        key={state.url}
        path={path}
        url={state.url}
        project={state.project}
        onClose={() => void closeTab(path)}
        onReplaced={() => setRev((r) => r + 1)}
      />
    </div>
  );
}
