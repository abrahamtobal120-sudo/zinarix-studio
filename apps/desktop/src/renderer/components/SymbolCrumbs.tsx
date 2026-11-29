import { useEffect, useMemo, useState } from 'react';
import { symbolChain, type SymbolNode } from '../../shared/symbolPath';
import { t } from '../i18n';
import { monaco } from '../monaco';
import { getMainEditor, setState, shallow, useStore, type State } from '../store';
import { Button, Tooltip } from '../ui';

type Editor = monaco.editor.IStandaloneCodeEditor;

/** Symbol tree of the editor's file, from whatever provider Monaco has (TS worker, LSP…). */
export async function documentSymbols(ed: Editor | null): Promise<SymbolNode[]> {
  const model = ed?.getModel();
  if (!ed || !model) return [];
  // Monaco registers this command (its outline uses it); the editor's command service is the
  // only way to reach it from the standalone API.
  const svc = (
    ed as unknown as {
      _commandService?: { executeCommand(id: string, ...args: unknown[]): Promise<unknown> };
    }
  )._commandService;
  try {
    return ((await svc?.executeCommand('_executeDocumentSymbolProvider', model.uri)) ??
      []) as SymbolNode[];
  } catch {
    return [];
  }
}

/**
 * The symbols of the file open in the main editor, kept fresh while it is edited. Empty while
 * `enabled` is false or the editor shows another file (a viewer tab, a tab switch in flight).
 */
export function useDocumentSymbols(path: string | null, enabled = true): SymbolNode[] {
  const [symbols, setSymbols] = useState<SymbolNode[]>([]);

  useEffect(() => {
    setSymbols([]);
    if (!path || !enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const uri = monaco.Uri.from({ scheme: 'file', path: `/${path}` }).toString();
    const load = (wait: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const ed = getMainEditor();
        if (ed?.getModel()?.uri.toString() !== uri) return void (live && setSymbols([]));
        void documentSymbols(ed).then((s) => live && setSymbols(s));
      }, wait);
    };
    // The language worker may still be starting when the file opens: ask again a bit later.
    load(150);
    const again = setTimeout(() => load(0), 2500);
    const sub = getMainEditor()?.onDidChangeModelContent(() => load(600));
    return () => {
      live = false;
      clearTimeout(timer);
      clearTimeout(again);
      sub?.dispose();
    };
  }, [path, enabled]);

  return symbols;
}

const NO_SYMBOLS: readonly SymbolNode[] = [];

/**
 * B7: the symbols around the cursor (class › method), after the path in the breadcrumbs.
 * A click opens the list of symbols of the file.
 */
export function SymbolCrumbs({ path }: { path: string }) {
  // The cursor in the store follows the focused group; these crumbs describe the main one.
  const symbols = useDocumentSymbols(path);
  // Subscribed to the chain itself, not to the cursor: moving inside the same symbol redraws
  // nothing. The chain is recomputed only when the cursor (a new object per move) changes.
  const select = useMemo(() => {
    let seen: State['cursor'] | null = null;
    let chain: readonly SymbolNode[] = NO_SYMBOLS;
    return (s: State): readonly SymbolNode[] => {
      if (s.editorFocus === 1 && s.split) return NO_SYMBOLS;
      if (s.cursor !== seen) {
        seen = s.cursor;
        chain = symbolChain(symbols, s.cursor.line, s.cursor.column);
      }
      return chain;
    };
  }, [symbols]);
  const chain = useStore(select, shallow);
  if (!chain.length) return null;
  return (
    // An item of the breadcrumb list in Editor.tsx (F4.3.1), after the parts of the path.
    <li className="crumb-symbols-item">
      <Tooltip content={t('crumbSymbols')}>
        <Button
          size="sm"
          variant="ghost"
          className="crumb-symbols"
          onClick={() => setState({ modal: { kind: 'symbols' } })}
        >
          {chain.map((s, i) => (
            <span key={`${i}:${s.name}`}>
              {i > 0 && (
                <span className="crumb-sep" aria-hidden="true">
                  ›
                </span>
              )}
              {s.name}
            </span>
          ))}
        </Button>
      </Tooltip>
    </li>
  );
}
