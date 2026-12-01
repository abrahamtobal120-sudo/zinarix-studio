import { useId, useMemo, useState } from 'react';
import { commands } from '../commands';
import { localKeysById } from '../localShortcuts';
import { t, type Key } from '../i18n';
import { setState, useStore } from '../store';
import { Button, Input, Kbd, Modal } from '../ui';
import './shortcuts.css';

/**
 * Redesign F3.2.2: the one list of shortcuts. The global ones come from the command table (with
 * the user's own shortcuts), grouped by area; "In each panel" lists the keys that only work
 * inside a panel. The search matches the name and the keys.
 */

export interface ShortcutRow {
  id: string;
  label: string;
  /** One or more shortcuts ("Ctrl+`", "Ctrl+J"). */
  keys: string[];
}

export interface ShortcutGroup {
  id: string;
  title: string;
  rows: ShortcutRow[];
}

const CATEGORY: [RegExp, Key][] = [
  [/^(workspace|file|tab|editor|quickOpen|goToSymbol|showOutline|palette)\b/, 'scCatFiles'],
  [/^(view|layout|git)\./, 'scCatView'],
  [/^(debug|problems|tests)\./, 'scCatDebug'],
  [/^(ai|chat|tasks)\./, 'scCatAi'],
  [/^terminal\./, 'scCatTerminal'],
  [/^video\./, 'scCatVideo'],
  [/^(app|help|license)\./, 'scCatApp'],
];

export function categoryOf(id: string): Key {
  return CATEGORY.find(([re]) => re.test(id))?.[1] ?? 'scCatOther';
}

/**
 * Keys that only work inside a panel (written by hand: those panels handle them themselves). A
 * third item is the local command (F6.1.4) whose keys the user may have changed.
 */
const PANELS: { title: Key; rows: [string, Key, string?][] }[] = [
  {
    title: 'scComposer',
    rows: [
      ['Enter', 'scSend'],
      ['Shift+Enter', 'scNewline'],
      ['Ctrl+Enter', 'scSendParallel', 'chat.sendParallel'],
      ['Shift+Tab', 'scMode', 'chat.cycleMode'],
      ['Esc', 'scStop', 'chat.stop'],
      ['↑ / ↓', 'scHistory'],
    ],
  },
  {
    title: 'scExplorer',
    rows: [
      ['↑ / ↓', 'scMove'],
      ['← / →', 'scFold'],
      ['Enter', 'scOpen'],
      ['F2', 'scRename'],
      ['Delete', 'scDelete'],
      ['Shift+F10', 'scMenu'],
    ],
  },
  {
    title: 'scVideo',
    rows: [
      ['Space', 'scPlay', 'video.playPause'],
      ['← / →', 'scFrame'],
      ['Home / End', 'scEnds'],
      ['J K L', 'scShuttle'],
      ['S', 'scSplit', 'video.split'],
      ['I / O', 'scInOut'],
      ['M', 'scMarker'],
      ['+ / -', 'scZoom'],
      ['Delete', 'scDelete', 'video.delete'],
      ['?', 'scVideoAll'],
    ],
  },
];

/** "Ctrl + S" and "ctrl+s" are the same text to the search. */
function squash(s: string): string {
  return s.toLowerCase().replace(/\s+/g, '');
}

/** Whether a row matches the search, by its name or by one of its keys. */
export function matches(row: ShortcutRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (row.label.toLowerCase().includes(q)) return true;
  const k = squash(q);
  return row.keys.some((x) => squash(x).includes(k));
}

/** The global shortcuts by area, in the order of the command table, then the panel ones. */
export function shortcutGroups(
  query = '',
  own: Readonly<Record<string, string>> = {},
): { global: ShortcutGroup[]; panels: ShortcutGroup[] } {
  // A second shortcut the user gave to another command is that command's (as in commands.ts).
  const taken = new Set(Object.values(own).filter(Boolean));
  const byCat = new Map<Key, ShortcutRow[]>();
  for (const c of commands()) {
    // Shortcuts of one area are in "In each panel".
    if (c.when) continue;
    const keys = [c.keys, c.altKeys && !taken.has(c.altKeys) ? c.altKeys : undefined].filter(
      (k): k is string => !!k,
    );
    if (!keys.length) continue;
    const row = { id: c.id, label: c.label, keys };
    if (!matches(row, query)) continue;
    const cat = categoryOf(c.id);
    byCat.set(cat, [...(byCat.get(cat) ?? []), row]);
  }
  const order = [...CATEGORY.map(([, k]) => k), 'scCatOther' as Key];
  const global = order
    .filter((k) => byCat.has(k))
    .map((k) => ({ id: k, title: t(k), rows: byCat.get(k)! }));
  const panels = PANELS.map((p) => ({
    id: p.title,
    title: t(p.title),
    rows: p.rows
      .map(([keys, label, id], i) => ({
        id: `${p.title}:${i}`,
        label: t(label),
        keys: id ? localKeysById(id, own) : [keys],
      }))
      .filter((r) => r.keys.length)
      .filter((r) => matches(r, query)),
  })).filter((g) => g.rows.length);
  return { global, panels };
}

function Table({ group, uid }: { group: ShortcutGroup; uid: string }) {
  const head = `${uid}-${group.id}`;
  return (
    <table className="shortcuts-table" aria-labelledby={head}>
      <caption id={head}>{group.title}</caption>
      <thead>
        <tr>
          <th scope="col">{t('scCommand')}</th>
          <th scope="col">{t('scKeys')}</th>
        </tr>
      </thead>
      <tbody>
        {group.rows.map((r) => (
          <tr key={r.id}>
            <td>{r.label}</td>
            <td>
              <span className="shortcuts-keys">
                {r.keys.map((k) => (
                  <Kbd key={k} keys={k} />
                ))}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const custom = useStore((s) => s.prefs.keybindings);
  const uid = useId();
  // commands() reads the same shortcuts; `custom` is here so a change draws the list again.
  const { global, panels } = useMemo(() => shortcutGroups(query, custom), [query, custom]);
  const none = !global.length && !panels.length;
  return (
    <Modal
      onClose={onClose}
      title={t('shortcuts')}
      size="md"
      className="shortcuts-dialog"
      footer={
        <Button
          variant="secondary"
          onClick={() => setState({ modal: { kind: 'settings', section: 'keys' } })}
        >
          {t('scEdit')}
        </Button>
      }
    >
      <Input
        type="search"
        autoFocus
        value={query}
        aria-label={t('scSearch')}
        placeholder={t('scSearch')}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="shortcuts-body">
        {global.map((g) => (
          <Table key={g.id} group={g} uid={uid} />
        ))}
        {panels.length > 0 && (
          <>
            <h3 className="shortcuts-section">{t('scPanels')}</h3>
            {panels.map((g) => (
              <Table key={g.id} group={g} uid={uid} />
            ))}
          </>
        )}
        {none && (
          <p className="shortcuts-none" role="status">
            {t('scNone')}
          </p>
        )}
      </div>
    </Modal>
  );
}
