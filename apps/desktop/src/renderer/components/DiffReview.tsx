import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { RewindFileView, TurnDiffFileView } from '../../shared/api';
import { hunks, type Hunk } from '../../shared/checkpoints';
import { errText } from '../errText';
import { t } from '../i18n';
import { api, openFile, reloadFromDisk, toast } from '../store';
import { Badge, Button, IconButton, PanelState } from '../ui';
import { Icon } from './Icon';
import { ModalShell } from './ModalShell';
import './diff-review.css';

/**
 * Fase 2 — every file one agent exchange changed, as blocks of lines the user keeps or puts
 * back. Only that exchange's change is shown (later ones are not mixed in); rejected blocks
 * are undone in the file as it is now, so later changes stay.
 */
export function DiffReview({
  conversationId,
  turn,
  folder,
  commands = 0,
  onClose,
}: {
  conversationId: string;
  /** The exchange's request id. */
  turn: string;
  folder?: string;
  /** Terminal commands that exchange ran (never undone). */
  commands?: number;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<TurnDiffFileView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** path → rejected block numbers. */
  const [rejected, setRejected] = useState<Record<string, number[]>>({});
  const [saving, setSaving] = useState(false);
  /** Bumped by "Retry" to load the diff again. */
  const [attempt, setAttempt] = useState(0);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    api()
      .ai.turnDiff(conversationId, turn, folder)
      .then((f) => live && setFiles(f))
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [conversationId, turn, folder, attempt]);

  const retry = () => {
    setError(null);
    setFiles(null);
    setAttempt((n) => n + 1);
  };

  const blocks = useMemo(
    () =>
      new Map((files ?? []).map((f) => [f.path, hunks(f.before ?? '', f.after ?? '')] as const)),
    [files],
  );
  const total = [...blocks.values()].reduce((n, h) => n + h.length, 0);
  /** Place of each file's first block among all of them: the blocks come in one after the other. */
  const firstOrder = useMemo(() => {
    let n = 0;
    return new Map(
      (files ?? []).map((f) => [
        f.path,
        (n += blocks.get(f.path)!.length) - blocks.get(f.path)!.length,
      ]),
    );
  }, [files, blocks]);
  const nRejected = Object.values(rejected).reduce((n, r) => n + r.length, 0);

  const toggle = (path: string, index: number, reject: boolean) =>
    setRejected((r) => {
      const cur = new Set(r[path] ?? []);
      if (reject) cur.add(index);
      else cur.delete(index);
      return { ...r, [path]: [...cur] };
    });
  const setFile = (path: string, reject: boolean) =>
    setRejected((r) => ({ ...r, [path]: reject ? blocks.get(path)!.map((h) => h.index) : [] }));

  const apply = async () => {
    if (!files) return;
    setSaving(true);
    let done = 0;
    try {
      for (const f of files) {
        const rej = rejected[f.path] ?? [];
        if (!rej.length) continue;
        // The main side rebuilds the file from disk (a file created and rejected whole goes).
        await api().ai.applyReview(conversationId, turn, f.path, rej, folder);
        await reloadFromDisk(f.path);
        done++;
      }
      toast(t('reviewApplied', { n: done }));
      onClose();
    } catch (e) {
      toast(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const jump = (i: number) =>
    body.current
      ?.querySelector<HTMLElement>(`[data-file="${i}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' });

  return (
    <ModalShell onClose={onClose} className="diff-review" labelledBy="diff-review-title">
      <div className="git-diff-head">
        <b id="diff-review-title">{t('reviewTitle')}</b>
        {files && (
          <span className="dim">
            {t('reviewSummary', { files: files.length, blocks: total, rejected: nRejected })}
          </span>
        )}
        <span className="spacer" />
        <IconButton
          icon={<Icon name="close" size={14} />}
          aria-label={t('close')}
          onClick={onClose}
        />
      </div>
      {commands > 0 && (
        <p className="rewind-warn" role="note">
          <Icon name="warning" size={13} /> {t('reviewCommands', { n: commands })}
        </p>
      )}
      <div className="diff-review-main">
        {files && files.length > 1 && (
          <nav className="diff-review-files" aria-label={t('reviewFiles')}>
            {files.map((f, i) => (
              <Button key={f.path} variant="ghost" size="sm" onClick={() => jump(i)} title={f.path}>
                <span className="diff-review-name">{f.path.split(/[\\/]/).pop()}</span>
                {(rejected[f.path]?.length ?? 0) > 0 && (
                  <Badge tone="danger" icon={<Icon name="undo" size={10} />}>
                    {rejected[f.path]!.length}
                  </Badge>
                )}
              </Button>
            ))}
          </nav>
        )}
        <div className="diff-review-body" ref={body} aria-busy={files === null && !error}>
          {error && (
            <PanelState
              kind="error"
              message={t('reviewLoadError')}
              detail={error}
              onRetry={retry}
            />
          )}
          {!error && files === null && <PanelState kind="loading" rows={6} />}
          {!error && files?.length === 0 && (
            <PanelState
              kind="empty"
              icon={<Icon name="check" size={20} />}
              title={t('reviewNothing')}
            />
          )}
          {files?.map((f, i) => (
            <section key={f.path} className="diff-review-file" data-file={i}>
              <header>
                <b>{f.path}</b>
                {f.changedSince && (
                  <span className="changed-since" title={t('reviewChangedSinceTitle')}>
                    <Icon name="warning" size={12} /> {t('reviewChangedSince')}
                  </span>
                )}
                <span className="dim">
                  {f.before === null
                    ? t('reviewCreated')
                    : f.after === null
                      ? t('reviewDeleted')
                      : ''}
                </span>
                <span className="spacer" />
                <Button
                  variant="ghost"
                  size="sm"
                  start={<Icon name="file" size={12} />}
                  onClick={() => void openFile(f.path)}
                >
                  {t('gitOpenFile')}
                </Button>
                <Button size="sm" onClick={() => setFile(f.path, false)}>
                  {t('reviewKeepAll')}
                </Button>
                <Button size="sm" onClick={() => setFile(f.path, true)}>
                  {t('reviewUndoAll')}
                </Button>
              </header>
              {blocks.get(f.path)!.map((h, k) => (
                <HunkView
                  key={h.index}
                  hunk={h}
                  order={firstOrder.get(f.path)! + k}
                  rejected={rejected[f.path]?.includes(h.index) ?? false}
                  onToggle={(r) => toggle(f.path, h.index, r)}
                />
              ))}
            </section>
          ))}
        </div>
      </div>
      <div className="diff-review-foot">
        <span className="dim">{t('reviewHint')}</span>
        <span className="spacer" />
        <Button onClick={onClose}>{t('cancel')}</Button>
        <Button
          variant="primary"
          disabled={!nRejected}
          loading={saving}
          start={<Icon name="check" size={13} />}
          onClick={() => void apply()}
        >
          {t('reviewApply', { n: nRejected })}
        </Button>
      </div>
    </ModalShell>
  );
}

const strip = (s: string) => s.replace(/\r?\n$/, '');

/** Blocks that come in one after the other; from this one on they come in together. */
const STAGGERED = 10;

function HunkView({
  hunk,
  order,
  rejected,
  onToggle,
}: {
  hunk: Hunk;
  /** Place among every block of the review (for the staggered entrance). */
  order: number;
  rejected: boolean;
  onToggle: (rejected: boolean) => void;
}) {
  /** Times "Keep" was pressed: each one pops its check again. */
  const [kept, setKept] = useState(0);
  return (
    <div
      className={`diff-review-hunk${rejected ? ' rejected' : ''}`}
      style={{ '--hunk-i': Math.min(order, STAGGERED - 1) } as CSSProperties}
    >
      <div className="diff-review-hunk-head">
        <code>
          @@ −{hunk.oldStart} +{hunk.newStart} @@ · +{hunk.added} −{hunk.removed}
        </code>
        <span className="spacer" />
        <Button
          size="sm"
          pressed={!rejected}
          start={
            <span key={kept} className={kept ? 'diff-keep-mark m-pop' : 'diff-keep-mark'}>
              <Icon name="check" size={12} />
            </span>
          }
          onClick={() => {
            setKept((n) => n + 1);
            onToggle(false);
          }}
        >
          {t('reviewKeep')}
        </Button>
        <Button
          size="sm"
          pressed={rejected}
          start={<Icon name="undo" size={12} />}
          onClick={() => onToggle(true)}
        >
          {t('reviewUndo')}
        </Button>
      </div>
      <pre>
        {hunk.lines.map((l, k) => (
          <div key={k} className={`l-${l.kind}`}>
            {/* The sign carries the state, so the diff also reads in grayscale. */}
            <span className="sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
            {strip(l.text) || ' '}
          </div>
        ))}
      </pre>
    </div>
  );
}

export type RewindMode = 'both' | 'code' | 'chat';

/** "Volver aquí": what to put back as it was before this message. */
export function RewindDialog({
  edits,
  commands,
  preview,
  onPick,
  onClose,
}: {
  /** File changes the agent made from this message on (tool steps). */
  edits: number;
  /** Commands the agent ran from this message on (they are not undone). */
  commands: number;
  /** Loads the files a rewind would write back (null while it cannot be known). */
  preview?: () => Promise<RewindFileView[]>;
  onPick: (mode: RewindMode) => void;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<RewindFileView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!preview) return;
    let live = true;
    preview()
      .then((f) => live && setFiles(f))
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [preview]);
  const edited = files?.filter((f) => f.edited).length ?? 0;
  const pick = (m: RewindMode) => {
    onClose();
    onPick(m);
  };
  return (
    <ModalShell
      onClose={onClose}
      className="confirm-dialog rewind-dialog"
      labelledBy="rewind-title"
    >
      <b id="rewind-title">{t('rewindTitle')}</b>
      <p className="dim">{t('rewindIntro', { n: edits })}</p>
      {preview && !files && !error && (
        <PanelState kind="loading" rows={3} label={t('rewindLoading')} />
      )}
      {files && files.length > 0 && (
        <ul className="rewind-files" aria-label={t('rewindFilesTitle')}>
          {files.map((f) => (
            <li key={f.path}>
              <code title={f.path}>{f.path}</code>
              {f.action === 'delete' && <span className="dim">{t('rewindDelete')}</span>}
              {f.edited && <span className="edited">{t('rewindEdited')}</span>}
            </li>
          ))}
        </ul>
      )}
      {files?.length === 0 && edits > 0 && <p className="dim">{t('rewindNoFiles')}</p>}
      {error && <PanelState kind="error" message={t('rewindPreviewError')} detail={error} />}
      {edited > 0 && (
        <p className="rewind-warn" role="note">
          <Icon name="warning" size={13} /> {t('rewindEditedWarn', { n: edited })}
        </p>
      )}
      {commands > 0 && (
        <p className="rewind-warn" role="note">
          <Icon name="warning" size={13} /> {t('rewindCommands', { n: commands })}
        </p>
      )}
      <div className="rewind-options">
        <Button
          variant="primary"
          start={<Icon name="undo" size={13} />}
          onClick={() => pick('both')}
          autoFocus
        >
          {t('rewindBoth')}
        </Button>
        <Button onClick={() => pick('code')}>{t('rewindCode')}</Button>
        <Button onClick={() => pick('chat')}>{t('rewindChat')}</Button>
        <Button variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
      </div>
    </ModalShell>
  );
}
