import { useEffect, useRef, useSyncExternalStore } from 'react';
import { monaco } from '../../monaco';
import { getState, useStore } from '../../store';
import { monacoTheme } from '../../themes';
import { prefOptions } from '../EditorSplit';
import { bundleText, onBundleText } from './bundleTab';
import { tdev } from './devStrings';
import './dev.css';

/**
 * The tab of the diagnostic bundle's content (Rediseño F7.4.9, "Ver contenido"): the JSON in a
 * Monaco editor of its own that cannot be changed (typing says so), with the editor's font
 * preferences, search and folding. Its model is dropped when the tab closes.
 */
export function BundleView() {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const text = useSyncExternalStore(onBundleText, bundleText);
  const prefs = useStore((s) => s.prefs);

  useEffect(() => {
    if (!host.current) return;
    const model = monaco.editor.createModel(bundleText(), 'json');
    const ed = monaco.editor.create(host.current, {
      model,
      ...prefOptions(getState().prefs),
      readOnly: true,
      readOnlyMessage: { value: tdev('dbReadOnly') },
      automaticLayout: true,
      theme: monacoTheme(getState().settings.theme),
      scrollBeyondLastLine: false,
      padding: { top: 6 },
      ariaLabel: tdev('dbViewLabel'),
    });
    editor.current = ed;
    return () => {
      editor.current = null;
      ed.dispose();
      model.dispose();
    };
  }, []);

  useEffect(() => {
    const model = editor.current?.getModel();
    if (model && model.getValue() !== text) model.setValue(text);
  }, [text]);

  useEffect(() => {
    editor.current?.updateOptions(prefOptions(prefs));
  }, [prefs]);

  return <div ref={host} className="dev-bundle-view" data-testid="dev-bundle-view" />;
}
