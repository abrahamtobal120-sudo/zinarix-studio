import { AccountSwitch } from './AccountSwitch';
import { Icon, type IconName } from './Icon';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  MailAccount,
  MailDraft,
  MailFolderView,
  MailMessageView,
  MailStatus,
  MailSummaryView,
  MailTarget,
} from '../../shared/api';
import { confirmDialog } from '../confirm';
import { pressable } from '../a11y';
import { t } from '../i18n';
import { api, toast } from '../store';
import { onMailDraft } from './mailto';
import { Button, IconButton, Input, PanelState, Textarea } from '../ui';

const errText = (e: unknown) =>
  String((e as Error).message ?? e).replace(
    /^Error invoking remote method '[^']*': (Error: )?/,
    '',
  );

const open = (url: string) => void api().app.openExternal(url);

/** Folder shown first: the inbox. */
const FOLDER_KEY = 'zinarix.mailFolder';

const FOLDER_ICON: Record<string, IconName> = {
  '\\Inbox': 'inbox',
  '\\Sent': 'send',
  '\\Drafts': 'edit',
  '\\Trash': 'trash',
  '\\Junk': 'warning',
  '\\Archive': 'archive',
  '\\Flagged': 'star',
  '\\All': 'mail',
};

/** Folders in the order mail apps show them; the rest follow, by name. */
const FOLDER_ORDER = [
  '\\Inbox',
  '\\Flagged',
  '\\Drafts',
  '\\Sent',
  '\\Junk',
  '\\Trash',
  '\\Archive',
  '\\All',
];

function sortFolders(fs: MailFolderView[]): MailFolderView[] {
  const rank = (f: MailFolderView) => {
    const i = FOLDER_ORDER.indexOf(f.specialUse ?? '');
    return i < 0 ? FOLDER_ORDER.length : i;
  };
  return [...fs].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The inbox is called "INBOX" by every server: show it in the user's language. */
const folderName = (f: { name: string; specialUse?: string | null }) =>
  f.specialUse === '\\Inbox' || f.name.toUpperCase() === 'INBOX' ? t('mlInbox') : f.name;

const EMPTY_ACCOUNT: MailAccount = {
  email: '',
  name: '',
  user: '',
  imapHost: '',
  imapPort: 993,
  smtpHost: '',
  smtpPort: 465,
};

/** Today: the hour; this year: day and month; older: the full date. */
function when(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear())
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return d.toLocaleDateString();
}

/** "Name <a@b>" → "Name" (the address when there is no name). */
function shortName(from: string): string {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(from);
  return m ? m[1] || m[2]! : from;
}

/** Addresses of a "Name <a@b>, c@d" list, lower-cased. */
function addresses(list: string): string[] {
  return [...list.matchAll(/[^\s<>,"]+@[^\s<>,"]+/g)].map((m) => m[0].toLowerCase());
}

const quote = (text: string) =>
  text
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');

/** The email HTML inside a document that opens links outside and has a light page. */
function srcDoc(html: string): string {
  // Explicit policy (not only the one inherited from the app): no scripts, no remote loads
  // (tracking pixels), only inline styles and embedded images.
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'"><base target="_blank"><style>body{margin:10px;font:14px/1.45 system-ui,sans-serif;color:#202124;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}</style></head><body>${html}</body></html>`;
}

export function MailPanel() {
  // A new body per mailbox: switching leaves nothing of the previous one on screen.
  const [gen, setGen] = useState(0);
  return <MailBody key={gen} reset={() => setGen((g) => g + 1)} />;
}

function MailBody({ reset }: { reset: () => void }) {
  const [st, setSt] = useState<MailStatus | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<MailAccount>(EMPTY_ACCOUNT);
  const [pass, setPass] = useState('');
  const [servers, setServers] = useState(false);
  const [guessed, setGuessed] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  /** An OAuth client is set up for "Sign in with Google" (null: not known yet). */
  const [gReady, setGReady] = useState<boolean | null>(null);
  const [gSetup, setGSetup] = useState(false);
  const [gClient, setGClient] = useState({ id: '', secret: '' });
  const [listError, setListError] = useState<string | null>(null);
  const [folders, setFolders] = useState<MailFolderView[]>([]);
  const [folder, setFolder] = useState(() => localStorage.getItem(FOLDER_KEY) ?? 'INBOX');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [list, setList] = useState<{ total: number; messages: MailSummaryView[] } | null>(null);
  const [page, setPage] = useState(0);
  const [msg, setMsg] = useState<MailMessageView | null>(null);
  const [draft, setDraft] = useState<MailDraft | null>(null);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  /** The last failed action and what it said: shown next to the controls that started it. */
  const [actErr, setActErr] = useState<{ name: string; msg: string } | null>(null);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setActErr(null);
    try {
      await fn();
    } catch (e) {
      const msg = errText(e);
      setActErr({ name: label.split(':')[0]!, msg });
      toast(msg);
    } finally {
      setBusy(null);
    }
  };

  const errFor = (...names: string[]) =>
    actErr && names.includes(actErr.name) ? (
      <div className="sb-act-err" role="alert">
        <Icon name="warning" size={13} /> {actErr.msg}
      </div>
    ) : null;

  const loadStatus = useCallback(() => {
    setStatusErr(null);
    void api()
      .mail.status()
      .then((s) => {
        setSt(s);
        // Account kept but its password is gone: only the password has to be typed again.
        if (!s.connected && s.account) {
          setForm({ ...EMPTY_ACCOUNT, ...s.account });
          setGuessed(s.account.email.split('@')[1] ?? '');
        }
      })
      .catch((e: unknown) => setStatusErr(errText(e)));
  }, []);

  // An e-mail link opened from the system (Varen as mail app) becomes a draft here.
  useEffect(
    () =>
      onMailDraft((d) => {
        setMsg(null);
        setDraft(d);
      }),
    [],
  );

  useEffect(() => {
    void api()
      .mail.googleReady()
      .then(setGReady)
      // Not known: the "Sign in with Google" buttons stay hidden, the password form still works.
      .catch(() => {});
    loadStatus();
  }, [loadStatus]);

  const loadFolders = useCallback(() => {
    void api()
      .mail.folders()
      .then((fs) => {
        setFolders(sortFolders(fs));
        // A saved folder that no longer exists falls back to the inbox.
        setFolder((cur) =>
          fs.some((f) => f.path === cur)
            ? cur
            : (fs.find((f) => f.specialUse === '\\Inbox')?.path ?? fs[0]?.path ?? 'INBOX'),
        );
      })
      .catch((e: unknown) => toast(errText(e)));
  }, []);

  /** Latest list request: an older answer (another folder or search) arriving late is dropped. */
  const listRequest = useRef(0);
  const loadList = useCallback(
    async (more = false) => {
      const next = more ? page + 1 : 0;
      const req = ++listRequest.current;
      try {
        const r = await api().mail.list(folder, next, search);
        if (req !== listRequest.current) return;
        setListError(null);
        setList((cur) =>
          more && cur ? { total: r.total, messages: [...cur.messages, ...r.messages] } : r,
        );
        setPage(next);
      } catch (e) {
        if (req !== listRequest.current) return;
        if (more) toast(errText(e));
        else {
          // Shown in the list (with a retry), not as an empty mailbox.
          setListError(errText(e));
          setList({ total: 0, messages: [] });
        }
      }
    },
    [folder, search, page],
  );

  useEffect(() => {
    if (st?.connected) loadFolders();
  }, [st?.connected, loadFolders]);

  useEffect(() => {
    if (!st?.connected) return;
    setList(null);
    void loadList();
    // Only a new folder or search reloads the list (not a new page).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.connected, folder, search]);

  // New mail shows up on its own while the list is on screen.
  useEffect(() => {
    if (!st?.connected || msg || draft || page > 0) return;
    const id = setInterval(() => {
      // Same stale-answer guard as loadList: a folder change meanwhile wins.
      const req = ++listRequest.current;
      void api()
        .mail.list(folder, 0, search)
        .then((r) => {
          if (req === listRequest.current) setList(r);
        })
        .catch(() => {});
      loadFolders();
    }, 60_000);
    return () => clearInterval(id);
  }, [st?.connected, msg, draft, page, folder, search, loadFolders]);

  /** Servers of a known provider; for any other domain, a guess (imap.domain / smtp.domain). */
  const fillPreset = async (email: string) => {
    const domain = email.trim().toLowerCase().split('@')[1];
    if (!domain || domain === guessed) return;
    setGuessed(domain);
    const p = await api().mail.preset(email);
    if (p) return setForm((f) => ({ ...p, name: f.name }));
    setForm((f) => ({
      ...f,
      user: email.trim(),
      imapHost: `imap.${domain}`,
      imapPort: 993,
      smtpHost: `smtp.${domain}`,
      smtpPort: 465,
    }));
    setServers(true);
  };

  const current = folders.find((f) => f.path === folder);
  const inDrafts = current?.specialUse === '\\Drafts';

  const connect = () =>
    void act('connect', async () => {
      const acc = { ...form, user: form.user || form.email };
      await api().mail.connect(acc, pass);
      setPass('');
      toast(t('mlConnected', { email: acc.email }));
      reset();
    });

  const googleLogin = () =>
    void act('google', async () => {
      const s = await api().mail.googleLogin(form.name || undefined);
      toast(t('mlConnected', { email: s.account?.email ?? '' }));
      reset();
    });

  const saveGoogleClient = () =>
    void act('gclient', async () => {
      await api().mail.setGoogleClient(gClient.id.trim(), gClient.secret.trim());
      setGReady(true);
      setGSetup(false);
    });

  const openMsg = (m: MailSummaryView) =>
    void act(`open:${m.uid}`, async () => {
      const full = await api().mail.open(folder, m.uid);
      // A saved draft opens in the composer, to keep writing it.
      if (current?.specialUse === '\\Drafts') {
        setDraft({
          to: full.to,
          cc: full.cc,
          subject: full.subject,
          text: full.text,
          references: full.references,
          draftUid: full.uid,
        });
        return;
      }
      setMsg(full);
      if (!m.seen) {
        setList(
          (cur) =>
            cur && {
              ...cur,
              messages: cur.messages.map((x) => (x.uid === m.uid ? { ...x, seen: true } : x)),
            },
        );
        loadFolders();
      }
    });

  const patchRow = (uid: number, p: Partial<MailSummaryView>) =>
    setList(
      (cur) =>
        cur && { ...cur, messages: cur.messages.map((x) => (x.uid === uid ? { ...x, ...p } : x)) },
    );

  const reply = (all: boolean) => {
    if (!msg) return;
    const me = st?.account?.email.toLowerCase();
    const cc = all
      ? [...addresses(msg.to), ...addresses(msg.cc)].filter(
          (a) => a !== me && !addresses(msg.replyTo).includes(a),
        )
      : [];
    setDraft({
      to: msg.replyTo,
      cc: cc.join(', '),
      subject: /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`,
      text: `\n\n${t('mlWrote', { date: new Date(msg.date).toLocaleString(), from: msg.from })}\n${quote(msg.text)}`,
      inReplyTo: msg.messageId,
      references: [...msg.references, ...(msg.messageId ? [msg.messageId] : [])],
    });
  };

  const forward = () => {
    if (!msg) return;
    if (msg.attachments.length) toast(t('mlFwdNoAttach'));
    setDraft({
      to: '',
      cc: '',
      subject: /^fwd?:/i.test(msg.subject) ? msg.subject : `Fwd: ${msg.subject}`,
      text: `\n\n${t('mlFwdHeader')}\n${t('mlFrom')}: ${msg.from}\n${t('mlDate')}: ${new Date(msg.date).toLocaleString()}\n${t('mlSubject')}: ${msg.subject}\n${t('mlTo')}: ${msg.to}\n\n${msg.text}`,
    });
  };

  const send = () => {
    if (!draft) return;
    void act('send', async () => {
      await api().mail.send(draft);
      setDraft(null);
      toast(t('mlSent'));
      if (draft.draftUid) draftsChanged();
    });
  };

  /** Back to the list of the Drafts folder, refreshed (a draft was saved, sent or deleted there). */
  const draftsChanged = () => {
    loadFolders();
    if (inDrafts) void loadList();
  };

  const saveDraft = () => {
    if (!draft) return;
    void act('draft', async () => {
      await api().mail.saveDraft(draft);
      setDraft(null);
      toast(t('mlDraftSaved'));
      draftsChanged();
    });
  };

  const deleteDraft = async () => {
    if (!draft?.draftUid || !(await confirmDialog(t('mlDraftDeleteConfirm'), { danger: true })))
      return;
    const uid = draft.draftUid;
    void act('draft', async () => {
      await api().mail.deleteDraft(uid);
      setDraft(null);
      draftsChanged();
    });
  };

  const closeDraft = async () => {
    const edited = !!draft && !!(draft.text.trim() || draft.subject.trim() || draft.to.trim());
    // A draft opened from the Drafts folder is already saved: closing just leaves it there.
    if (edited && !draft?.draftUid && !(await confirmDialog(t('mlDiscard'), { danger: true })))
      return;
    setDraft(null);
  };

  const moveMsg = (uid: number, to: MailTarget, done: string) =>
    void act('move', async () => {
      await api().mail.move(folder, uid, to);
      setList(
        (cur) =>
          cur && { total: cur.total - 1, messages: cur.messages.filter((m) => m.uid !== uid) },
      );
      setMsg(null);
      toast(done);
      loadFolders();
    });

  const title = (
    <div className="sidebar-title">
      <span className="panel-title">{t('mlTitle')}</span>
      <span className="sidebar-actions">
        {st?.connected && !draft && (
          <>
            <IconButton
              aria-label={t('mlCompose')}
              icon={<Icon name="edit" size={15} />}
              onClick={() => setDraft({ to: '', cc: '', subject: '', text: '' })}
            />
            <IconButton
              aria-label={t('gitRefresh')}
              icon={<Icon name="refresh" size={15} />}
              onClick={() => {
                loadFolders();
                void loadList();
              }}
            />
          </>
        )}
      </span>
    </div>
  );

  if (!st && statusErr) {
    return (
      <div className="explorer">
        {title}
        <PanelState
          kind="error"
          message={t('mlStatusFailed')}
          detail={statusErr}
          onRetry={loadStatus}
        />
      </div>
    );
  }

  if (!st) {
    return (
      <div className="explorer">
        {title}
        <PanelState kind="loading" label={t('mlLoading')} />
      </div>
    );
  }

  const account = (
    <>
      <AccountSwitch
        icon={<Icon name="mail" size={12} />}
        label={st.account?.email ?? ''}
        title={st.account?.user}
        accounts={st.accounts.map((a) => ({ id: a.email, label: a.email }))}
        active={st.account?.email ?? null}
        busy={busy !== null}
        onUse={(email) =>
          void act('use', async () => {
            await api().mail.useAccount(email);
            reset();
          })
        }
        onAdd={() => {
          setForm(EMPTY_ACCOUNT);
          setPass('');
          setGuessed('');
          setServers(false);
          setAdding(true);
        }}
        onLogout={async () => {
          if (
            await confirmDialog(t('mlLogoutConfirm', { email: st.account?.email ?? '' }), {
              danger: true,
            })
          )
            void act('logout', async () => {
              await api().mail.logout();
              reset();
            });
        }}
      />
      {errFor('use', 'logout')}
    </>
  );

  if (!st.connected || adding) {
    const field = (key: keyof MailAccount, ph: string, type = 'text', label = ph) => (
      <Input
        type={type}
        value={String(form[key] ?? '')}
        placeholder={ph}
        aria-label={label}
        spellCheck={false}
        onChange={(e) =>
          setForm({ ...form, [key]: type === 'number' ? Number(e.target.value) : e.target.value })
        }
      />
    );
    const ready =
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim()) &&
      !!pass &&
      !!form.imapHost.trim() &&
      !!form.smtpHost.trim();
    return (
      <div className="explorer">
        {title}
        {!adding && st.accounts.length > 1 && account}
        <div className="sidebar-empty vc-connect ml-connect">
          <p>
            {adding
              ? t('acctAddIntro')
              : st.account?.auth === 'google'
                ? t('mlGoogleAgain')
                : st.account
                  ? t('mlPassAgain')
                  : t('mlIntro')}
          </p>
          {gReady && !gSetup && (
            <Button
              variant="primary"
              loading={busy === 'google'}
              disabled={busy !== null && busy !== 'google'}
              onClick={googleLogin}
            >
              {busy === 'google' ? t('mlGoogleWaiting') : t('mlGoogle')}
            </Button>
          )}
          {gReady === false && !gSetup && (
            <Button onClick={() => setGSetup(true)}>{t('mlGoogleSetup')}</Button>
          )}
          {errFor('google')}
          {gSetup && (
            <div className="ml-servers">
              <p className="vc-hint">{t('mlGoogleSetupHint')}</p>
              <Button
                variant="ghost"
                className="ml-link"
                start={<Icon name="external" size={13} />}
                onClick={() => open('https://console.cloud.google.com/apis/credentials')}
              >
                {t('mlGoogleConsole')}
              </Button>
              <Input
                value={gClient.id}
                aria-label={t('mlClientIdPh')}
                placeholder={t('mlClientIdPh')}
                spellCheck={false}
                onChange={(e) => setGClient({ ...gClient, id: e.target.value })}
              />
              <Input
                type="password"
                value={gClient.secret}
                aria-label={t('mlClientSecretPh')}
                placeholder={t('mlClientSecretPh')}
                onChange={(e) => setGClient({ ...gClient, secret: e.target.value })}
              />
              <div className="git-connect-actions">
                <Button
                  variant="primary"
                  loading={busy === 'gclient'}
                  disabled={gClient.id.trim().length < 10 || (busy !== null && busy !== 'gclient')}
                  onClick={saveGoogleClient}
                >
                  {t('mlGoogleSave')}
                </Button>
                <Button variant="ghost" onClick={() => setGSetup(false)}>
                  {t('mlCancel')}
                </Button>
              </div>
              {errFor('gclient')}
            </div>
          )}
          {gReady && !gSetup && (
            <Button variant="ghost" className="ml-link" onClick={() => setGSetup(true)}>
              {t('mlGoogleChange')}
            </Button>
          )}
          <p className="vc-hint">{t('mlOrPassword')}</p>
          <Input
            type="email"
            value={form.email}
            aria-label={t('mlEmail')}
            placeholder={t('mlEmail')}
            spellCheck={false}
            onChange={(e) =>
              setForm({
                ...form,
                email: e.target.value,
                // The login follows the address unless it was changed by hand.
                user: !form.user || form.user === form.email ? e.target.value : form.user,
              })
            }
            onBlur={(e) => void fillPreset(e.target.value)}
          />
          <Input
            type="password"
            value={pass}
            aria-label={t('mlPassword')}
            placeholder={t('mlPassword')}
            onChange={(e) => setPass(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && ready && !busy) connect();
            }}
          />
          {field('name', t('mlName'))}
          <Button
            variant="ghost"
            className="ml-link"
            aria-expanded={servers}
            start={<Icon name={servers ? 'chevronDown' : 'chevron'} size={13} />}
            onClick={() => setServers(!servers)}
          >
            {t('mlServers')}
            {!servers && form.imapHost ? ` · ${form.imapHost}` : ''}
          </Button>
          {servers && (
            <div className="ml-servers">
              {field('user', t('mlUser'))}
              <div className="ml-hostport">
                {field('imapHost', 'imap.servidor.com', 'text', t('mlImapHost'))}
                {field('imapPort', '993', 'number', t('mlImapPort'))}
              </div>
              <div className="ml-hostport">
                {field('smtpHost', 'smtp.servidor.com', 'text', t('mlSmtpHost'))}
                {field('smtpPort', '465', 'number', t('mlSmtpPort'))}
              </div>
            </div>
          )}
          <Button
            variant="primary"
            loading={busy === 'connect'}
            disabled={!ready || (busy !== null && busy !== 'connect')}
            onClick={connect}
          >
            {t('mlConnect')}
          </Button>
          {errFor('connect')}
          {adding && (
            <Button variant="ghost" className="ml-link" onClick={() => setAdding(false)}>
              {t('acctCancel')}
            </Button>
          )}
          <p className="vc-hint">{t('mlAppPassHint')}</p>
          <Button
            variant="ghost"
            className="ml-link"
            start={<Icon name="external" size={13} />}
            onClick={() => open('https://myaccount.google.com/apppasswords')}
          >
            {t('mlGmailPass')}
          </Button>
        </div>
      </div>
    );
  }

  if (draft) {
    const set = (p: Partial<MailDraft>) => setDraft({ ...draft, ...p });
    return (
      <div className="explorer">
        {title}
        {account}
        <div className="vc-form ml-compose">
          <Input
            value={draft.to}
            aria-label={t('mlTo')}
            placeholder={t('mlTo')}
            spellCheck={false}
            autoFocus={!draft.to}
            onChange={(e) => set({ to: e.target.value })}
          />
          <Input
            value={draft.cc ?? ''}
            aria-label={t('mlCc')}
            placeholder={t('mlCc')}
            spellCheck={false}
            onChange={(e) => set({ cc: e.target.value })}
          />
          <Input
            value={draft.subject}
            aria-label={t('mlSubject')}
            placeholder={t('mlSubject')}
            onChange={(e) => set({ subject: e.target.value })}
          />
          <Textarea
            value={draft.text}
            aria-label={t('mlBody')}
            placeholder={t('mlBody')}
            autoFocus={!!draft.to}
            onChange={(e) => set({ text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && draft.to.trim()) send();
            }}
          />
          <div className="git-connect-actions">
            <Button
              variant="primary"
              loading={busy === 'send'}
              start={<Icon name="send" size={14} />}
              disabled={!addresses(draft.to).length || (busy !== null && busy !== 'send')}
              onClick={send}
            >
              {t('mlSend')}
            </Button>
            <Button
              loading={busy === 'draft'}
              disabled={busy !== null && busy !== 'draft'}
              onClick={saveDraft}
            >
              {t('mlSaveDraft')}
            </Button>
            <Button variant="ghost" onClick={closeDraft}>
              {draft.draftUid ? t('mlClose') : t('mlCancel')}
            </Button>
            {draft.draftUid && (
              <IconButton
                aria-label={t('mlDraftDelete')}
                variant="danger"
                icon={<Icon name="trash" size={14} />}
                disabled={busy !== null}
                onClick={deleteDraft}
              />
            )}
          </div>
          {errFor('send', 'draft')}
        </div>
      </div>
    );
  }

  if (msg) {
    const role = current?.specialUse ?? null;
    const flagged = list?.messages.find((m) => m.uid === msg.uid)?.flagged ?? false;
    const glyph = (g: string) => (
      <span className="ml-glyph" aria-hidden="true">
        {g}
      </span>
    );
    return (
      <div className="explorer">
        {title}
        <div className="git-branchbar ml-actions">
          <IconButton
            aria-label={t('mlBack')}
            icon={<Icon name="back" size={14} />}
            onClick={() => setMsg(null)}
          />
          <span className="spacer" />
          <IconButton aria-label={t('mlReply')} icon={glyph('↩')} onClick={() => reply(false)} />
          <IconButton aria-label={t('mlReplyAll')} icon={glyph('↩↩')} onClick={() => reply(true)} />
          <IconButton aria-label={t('mlForward')} icon={glyph('↪')} onClick={forward} />
          <IconButton
            aria-label={flagged ? t('mlUnstar') : t('mlStar')}
            pressed={flagged}
            icon={<Icon name={flagged ? 'starFilled' : 'star'} size={14} />}
            onClick={() =>
              void act('flag', async () => {
                await api().mail.setFlag(folder, msg.uid, 'flagged', !flagged);
                patchRow(msg.uid, { flagged: !flagged });
              })
            }
          />
          <IconButton
            aria-label={t('mlUnread')}
            icon={<Icon name="mail" size={14} />}
            onClick={() =>
              void act('unread', async () => {
                await api().mail.setFlag(folder, msg.uid, 'seen', false);
                patchRow(msg.uid, { seen: false });
                setMsg(null);
                loadFolders();
              })
            }
          />
          {role === '\\Junk' ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => moveMsg(msg.uid, 'inbox', t('mlMovedInbox'))}
            >
              {t('mlNotSpam')}
            </Button>
          ) : role === '\\Trash' ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => moveMsg(msg.uid, 'inbox', t('mlMovedInbox'))}
            >
              {t('mlRestore')}
            </Button>
          ) : (
            <>
              {role !== '\\All' && role !== '\\Archive' && (
                <IconButton
                  aria-label={t('mlArchive')}
                  icon={<Icon name="archive" size={14} />}
                  onClick={() => moveMsg(msg.uid, 'archive', t('mlArchived'))}
                />
              )}
              {role !== '\\Sent' && role !== '\\Drafts' && (
                <IconButton
                  aria-label={t('mlSpam')}
                  icon={<Icon name="warning" size={14} />}
                  onClick={() => moveMsg(msg.uid, 'junk', t('mlSpammed'))}
                />
              )}
            </>
          )}
          <IconButton
            aria-label={role === '\\Trash' ? t('mlDeleteForever') : t('mlTrash')}
            icon={<Icon name="trash" size={14} />}
            onClick={async () => {
              if (
                !(await confirmDialog(
                  role === '\\Trash' ? t('mlDeleteForeverConfirm') : t('mlTrashConfirm'),
                  { danger: true },
                ))
              )
                return;
              void act('trash', async () => {
                await api().mail.trash(folder, msg.uid);
                setList(
                  (cur) =>
                    cur && {
                      total: cur.total - 1,
                      messages: cur.messages.filter((m) => m.uid !== msg.uid),
                    },
                );
                setMsg(null);
                toast(t('mlTrashed'));
                loadFolders();
              });
            }}
          />
        </div>
        {errFor('flag', 'unread', 'move', 'trash')}
        <div className="ml-head">
          <div className="ml-subject">{msg.subject || t('mlNoSubject')}</div>
          <div className="ml-meta">
            <strong>{msg.from}</strong>
          </div>
          <div className="ml-meta">
            {t('mlTo')}: {msg.to}
            {msg.cc && ` · ${t('mlCc')}: ${msg.cc}`}
          </div>
          <div className="ml-meta">{new Date(msg.date).toLocaleString()}</div>
          {msg.attachments.length > 0 && (
            <div className="ml-attachments">
              {msg.attachments.map((a) => (
                <Button
                  key={a.index}
                  size="sm"
                  title={`${a.contentType} · ${Math.ceil(a.size / 1024)} KB`}
                  start={<Icon name="paperclip" size={12} />}
                  onClick={() =>
                    void act('save', async () => {
                      const p = await api().mail.saveAttachment(folder, msg.uid, a.index);
                      if (p) toast(t('mlSaved', { path: p }));
                    })
                  }
                >
                  {a.filename}
                </Button>
              ))}
            </div>
          )}
          {errFor('save')}
        </div>
        {msg.html ? (
          <>
            {/* No scripts and no access to the app: the mail runs in an opaque, sandboxed frame. */}
            <iframe
              className="ml-body"
              title={msg.subject}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={srcDoc(msg.html)}
            />
            <div className="ml-note">{t('mlRemoteBlocked')}</div>
          </>
        ) : (
          <pre className="ml-body ml-text">{msg.text}</pre>
        )}
      </div>
    );
  }

  return (
    <div className="explorer">
      {title}
      {account}
      <div className="ml-folders" role="group" aria-label={t('mlFolders')}>
        {(folders.length
          ? folders
          : [{ path: folder, name: folder, specialUse: null, unseen: 0, messages: 0 }]
        ).map((f) => {
          // Drafts show how many there are; the rest, how many are unread.
          const count = f.specialUse === '\\Drafts' ? f.messages : f.unseen;
          const name = folderName(f);
          return (
            <Button
              key={f.path}
              size="sm"
              variant="ghost"
              className="ml-folder"
              pressed={f.path === folder}
              // The full path only when it says more than the name on the button.
              title={f.path !== name ? f.path : undefined}
              start={<Icon name={FOLDER_ICON[f.specialUse ?? ''] ?? 'tag'} size={12} />}
              onClick={() => {
                setFolder(f.path);
                setMsg(null);
                localStorage.setItem(FOLDER_KEY, f.path);
              }}
            >
              <span className="ml-folder-name">{name}</span>
              {count > 0 && <span className="ml-folder-count">{count}</span>}
            </Button>
          );
        })}
      </div>
      <div className="vc-toolbar">
        <Input
          type="search"
          value={query}
          aria-label={t('mlSearch')}
          placeholder={t('mlSearch')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setSearch(query.trim());
            if (e.key === 'Escape') {
              setQuery('');
              setSearch('');
            }
          }}
        />
      </div>
      <div className="tree git-list">
        <div className="git-group">
          <span>
            {current ? folderName(current) : folder}{' '}
            <span className="git-count">{list ? list.total : '…'}</span>
          </span>
        </div>
        {!list && <PanelState kind="loading" label={t('mlLoading')} />}
        {listError && (
          <PanelState
            kind="error"
            message={t('mlListFailed')}
            detail={listError}
            onRetry={() => void loadList()}
          />
        )}
        {!listError && list?.messages.length === 0 && (
          <PanelState
            kind="empty"
            icon={<Icon name={search ? 'search' : 'inbox'} size={20} />}
            title={search ? t('mlNoResults') : t('mlEmpty')}
            action={
              search ? (
                <Button
                  size="sm"
                  onClick={() => {
                    setQuery('');
                    setSearch('');
                  }}
                >
                  {t('mlClearSearch')}
                </Button>
              ) : undefined
            }
          />
        )}
        {list?.messages.map((m) => (
          <div
            key={m.uid}
            className={`ml-row${m.seen ? '' : ' unread'}${busy === `open:${m.uid}` ? ' busy' : ''}`}
            title={`${m.from}\n${m.subject}`}
            {...pressable(() => openMsg(m))}
          >
            <div className="ml-line">
              <span className="ml-from">
                {current?.specialUse === '\\Sent' || inDrafts
                  ? shortName(m.to) || t('mlNoRecipient')
                  : shortName(m.from)}
              </span>
              {m.flagged && (
                <span className="ml-star" role="img" aria-label={t('mlStarred')}>
                  ★
                </span>
              )}
              {m.attachments && <Icon name="paperclip" size={11} />}
              <span className="ml-date">{when(m.date)}</span>
            </div>
            <div className="ml-subj">{m.subject || t('mlNoSubject')}</div>
          </div>
        ))}
        {errFor('open')}
        {list && list.messages.length < list.total && (
          <div className="sb-pager">
            <Button variant="ghost" size="sm" onClick={() => void loadList(true)}>
              {t('mlMore')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
