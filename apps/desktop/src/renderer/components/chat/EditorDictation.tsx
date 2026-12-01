import { useEffect, useRef } from 'react';
import { commentDictation, identifiersIn, insertDictation } from '../../../shared/dictation';
import { errText } from '../../errText';
import { monaco } from '../../monaco';
import { focusedPath, getEditor, toast } from '../../store';
import { DictationButton } from './DictationButton';
import { tdict } from './dictationStrings';
import { useDictation } from './useDictation';

/** Event the "Dictar comentario" command (Ctrl+Alt+Space, palette, right click) sends. */
export const DICTATE_COMMENT_EVENT = 'zinarix:dictate-comment';

let last = { at: 0, from: '' };
/**
 * One press of Ctrl+Alt+Space can reach both the page and the app menu's accelerator (in either
 * order): the second one, from the other path and right after, is the same press.
 */
export function toggleCommentDictation(from: 'key' | 'command' = 'command'): void {
  const now = Date.now();
  if (from !== last.from && now - last.at < 400) return;
  last = { at: now, from };
  window.dispatchEvent(new Event(DICTATE_COMMENT_EVENT));
}

/** Ctrl+Alt+Space (Monaco keeps the keys it sees, so the page handles them itself). */
const isCommentKey = (e: KeyboardEvent) =>
  e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && (e.code === 'Space' || e.key === ' ');

/** "Dictar comentario" in the editor's right-click menu (the shortcut lives in commands.ts). */
export function attachDictationAction(ed: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable {
  return ed.addAction({
    id: 'zinarix.dictateComment',
    label: tdict('comment'),
    contextMenuGroupId: '1_modification',
    contextMenuOrder: 9,
    run: () => toggleCommentDictation(),
  });
}

/** Names of the code around the cursor (±40 lines), for the hint. */
function namesNear(ed: monaco.editor.IStandaloneCodeEditor): string[] {
  const model = ed.getModel();
  const pos = ed.getPosition();
  if (!model || !pos) return [];
  const from = Math.max(1, pos.lineNumber - 40);
  const to = Math.min(model.getLineCount(), pos.lineNumber + 40);
  return identifiersIn(
    model.getValueInRange(new monaco.Range(from, 1, to, model.getLineMaxColumn(to))),
    30,
  );
}

/**
 * Puts the dictated words in the editor as a comment (shared/dictation.ts commentDictation):
 * at the cursor when it is already in a comment, as the comment of an empty line, or on a new
 * comment line above a line of code. One undo step.
 */
export function placeComment(ed: monaco.editor.IStandaloneCodeEditor, text: string): boolean {
  const model = ed.getModel();
  const sel = ed.getSelection();
  if (!model || !sel) return false;
  const line = sel.startLineNumber;
  const content = model.getLineContent(line);
  const full = new monaco.Range(line, 1, line, model.getLineMaxColumn(line));
  const where = commentDictation(content, sel.startColumn, model.getLanguageId(), text);
  ed.pushUndoStop();
  if (where.kind === 'insert') {
    const end = sel.endLineNumber === line ? sel.endColumn : sel.startColumn;
    const r = insertDictation(content, sel.startColumn - 1, end - 1, text);
    ed.executeEdits('dictation', [{ range: full, text: r.value }]);
    ed.setPosition({ lineNumber: line, column: r.caret + 1 });
  } else if (where.kind === 'replaceLine') {
    ed.executeEdits('dictation', [{ range: full, text: where.text }]);
    ed.setPosition({ lineNumber: line, column: where.caret });
  } else {
    const eol = model.getEOL();
    ed.executeEdits('dictation', [
      { range: new monaco.Range(line, 1, line, 1), text: where.text + eol },
    ]);
    ed.setPosition({ lineNumber: line, column: where.text.length + 1 });
  }
  ed.pushUndoStop();
  ed.revealPositionInCenterIfOutsideViewport(ed.getPosition()!);
  ed.focus();
  return true;
}

/**
 * 3.1b: dictation in the editor. Ctrl+Alt+Space (or the palette / right click) starts it, the
 * same keys finish it and Esc cancels it. While the microphone is open a small bar says so.
 */
export function EditorDictation() {
  /** The editor the dictation started in (the text goes there even if the focus moved). */
  const target = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const dictation = useDictation({
    onText: (text) => {
      const ed = target.current;
      if (!ed?.getModel()) return toast(tdict('noEditor'));
      if (placeComment(ed, text)) toast(tdict('commentDone'));
    },
    onEmpty: () => toast(tdict('empty')),
    onError: (kind, err) =>
      toast(
        kind === 'denied'
          ? tdict('denied')
          : tdict(kind === 'mic' ? 'noMic' : 'failed', { e: errText(err) }),
      ),
    hint: () => {
      const ed = target.current;
      return { path: focusedPath() ?? undefined, words: ed ? namesNear(ed) : [] };
    },
  });
  const { state, start, stop, abort } = dictation;

  useEffect(() => {
    const toggle = () => {
      if (state === 'idle') {
        const ed = getEditor();
        if (!ed?.getModel()) return toast(tdict('noEditor'));
        target.current = ed;
        void start();
      } else if (state === 'recording' || state === 'starting') stop();
    };
    const esc = (e: KeyboardEvent) => {
      if (isCommentKey(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) toggleCommentDictation('key');
        return;
      }
      if (e.key !== 'Escape' || state === 'idle') return;
      e.preventDefault();
      e.stopPropagation();
      abort();
      target.current?.focus();
    };
    window.addEventListener(DICTATE_COMMENT_EVENT, toggle);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener(DICTATE_COMMENT_EVENT, toggle);
      window.removeEventListener('keydown', esc, true);
    };
  }, [state, start, stop, abort]);

  if (state === 'idle') return null;
  return (
    <div className="editor-dictation" role="group" aria-label={tdict('commentLive')}>
      <span className="editor-dictation-title">{tdict('commentLive')}</span>
      <DictationButton
        state={state}
        level={dictation.level}
        elapsed={dictation.elapsed}
        onStart={() => void start()}
        onStop={() => stop()}
        onCancel={() => abort()}
        startLabel={tdict('comment')}
        hint={tdict('commentHint')}
        shortcut="Ctrl+Alt+Space"
      />
      <span className="editor-dictation-keys dim small">{tdict('commentKeys')}</span>
    </div>
  );
}
