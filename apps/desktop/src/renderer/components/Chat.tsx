import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ComponentProps, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type {
  ActiveRulesView,
  AgentKitView,
  ChatContext,
  ChatEventView,
  OmniApi,
  ToolDecision,
} from '../../shared/api';
import { AUTO_MODEL } from '../../shared/api';
import { foldersOf, type CollectionEntry } from '../../shared/collections';
import {
  agentMentionContext,
  mentionAgentsFromBoard,
  mentionModules,
  parseAgentMentions,
  slugAgents,
  type AgentMentions,
  type MentionModule,
  type SluggedAgent,
} from '../../shared/mentions';
import { agentKitItems, type KitKind } from './AgentKitMenu';
import { GOAL_DEFAULTS, type GoalSpec } from '../../shared/agentKit';
import { NEW_TASK_EVENT, TasksPanel, taskBadge, useTasks, type NewTaskSeed } from './TasksPanel';
import { confirmDialog } from '../confirm';
import { errText } from '../errText';
import { announce } from '../announce';
import { lang, t } from '../i18n';
import { TURN_PAGE, hiddenTurns, showEarlier } from '../virtualList';
import {
  api,
  chatTab,
  focusedChat,
  getState,
  isChatVisible,
  newChat,
  newChatInFolder,
  newParallelChat,
  newQuestionChat,
  newRequestId,
  openFile,
  reloadFromDisk,
  refreshSettings,
  saveChatMode,
  selectChat,
  setState,
  shallow,
  toast,
  toastError,
  toggleChatList,
  toggleChatSplit,
  updateChat,
  updatePrefs,
  useStore,
} from '../store';
import { runCommand } from '../commands';
import { localCommandFor } from '../localShortcuts';
import { ErrorBoundary } from './ErrorBoundary';
import { Icon } from './Icon';
import { useOnline } from './OfflineGames';
import { openStudio } from './video/videoStore';
import { ProviderLogo } from './ProviderLogo';
import { AutoLogo } from './AutoLogo';
import { ChatHistory } from './ChatHistory';
import { SendButton } from './ChatSendMenu';
import { DiffReview, RewindDialog, type RewindMode } from './DiffReview';
import { latestTodos, ModeMenu, modeHint, modeLabel, PlanEditor, TaskList } from './AgentPlan';
import type { ChatMode } from '../../shared/agentModes';
import { queueRetryDelay } from '../../shared/chatQueue';
import {
  modeFrom,
  nextMode,
  planApprovedPrompt,
  planStates,
  usesAgent,
} from '../../shared/agentModes';
import { listTerminals, sendTerminalToChat, type TerminalSession } from './Terminal';
import { ChatList, ChatStatus, chatStatusText, folderName } from './chat/ChatList';
import { CompactCard, TurnView } from './chat/TurnView';
import { announceAnswerEnd, announceAnswerStart, runTurnCommand } from './chat/chatA11y';
import { listenMainAnnouncements, runAgentCommand } from './chat/agentA11y';
import { handles, pendingJumps, requestCloseChat, type ChatHandle } from './chat/handles';
import {
  EDIT_TOOLS,
  imageAlt,
  stepsOf,
  type ToolStep,
  type Turn,
  type TurnActions,
} from './chat/types';
import { approvalChoices } from '../../shared/agentsBoard';
import { actionQuestion, ProgressNarrator } from '../../shared/voiceNarration';

import {
  IMAGE_MIME,
  MAX_CHAT_IMAGES,
  MAX_HISTORY,
  compactable,
  compactedHistory,
  loadReasoning,
  loadSaver,
  saveSaver,
  mentionedFiles,
  metaLine,
  newTurnId,
  pairTurns,
  fitImage,
  remember,
  shortcutOf,
  type PendingImage,
  type ReasoningLevel,
  type SavedDisplay,
  type Suggest,
} from './chat/helpers';
import { phoneTurns, pushToPhone } from './chat/phone';
import { chatEnters, playChatEnters, type ChatPanes } from './chat/switchMotion';
import { WebTaskAvatar, loadAvatar, saveAvatar, type WebTaskAvatarId } from './chat/WebTaskAvatar';
import {
  AddMenu,
  ChatEmpty,
  loadWebTaskOpts,
  minutesLabel,
  skillLabel,
  PendingAttachments,
  PendingImages,
  Pill,
  QueuePanel,
  ReasoningSelect,
  rulesMenuItems,
  saveReasoning,
  SuggestList,
  suggestOptionId,
} from './chat/Composer';
import { DictationButton } from './chat/DictationButton';
import { tdict } from './chat/dictationStrings';
import { useDictation } from './chat/useDictation';
import { VoiceBar, VoiceButton } from './chat/VoiceBar';
import { useVoiceChat } from './chat/useVoiceChat';
import { tvoice } from './chat/voiceStrings';
import { insertDictation } from '../../shared/dictation';
import { Button, IconButton, Menu, PanelState, Tabs, Tooltip, type TabItem } from '../ui';
import { currentFileContext, mentionContext, suggestFor, type SuggestSource } from './chat/context';
import { applyUpdates, batcher, chatHistory, eventUpdate, nearEnd } from './chat/stream';
import { passThroughTracker } from './chat/passThrough';
import { runSlashCommand } from './chat/slash';
import { ResourceWatch, staleResourceContext } from './chat/mcpWatch';
import { MCP_APP_MESSAGE, type McpAppMessageDetail } from './mcpApps/McpAppFrame';
import type { McpPromptView, McpResourceView } from '../../shared/mcpContext';
import { dragHasImage, useDragHover } from './chat/dragHover';

export { closeChatFromTab, focusedChatTab } from './chat/handles';
export { askAgent, askInChat, runPhoneAction, setPhoneTarget } from './chat/phone';
import { PhasesPanel, PhasesPicker, usePhases } from './PhasesPanel';
import { isAnalyzePrompt } from '../../shared/phases';

const NO_KIT_COMMANDS: AgentKitView['commands'] = [];
const NO_KIT_SKILLS: AgentKitView['skills'] = [];

/** The queue with the countdown of a waiting retry: its tick redraws this, not the chat. */
function LiveQueuePanel(props: ComponentProps<typeof QueuePanel>) {
  const { retry } = props;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!retry) return;
    const h = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(h);
  }, [retry]);
  return <QueuePanel {...props} />;
}

interface TurnListProps {
  /** The chat is on screen. */
  visible: boolean;
  turns: Turn[];
  /** Turns left out at the start of a long conversation. */
  hidden: number;
  showCompacted: boolean;
  onToggleCompacted: () => void;
  running: string[];
  busy: boolean;
  lastUser: number;
  plans: ComponentProps<typeof TurnView>['planState'][];
  defaultModel: string | null;
  agentMode: boolean;
  actions: TurnActions;
}

/**
 * The messages of a chat. A chat that is not on screen (`display: none`) keeps what it had
 * drawn: what arrives meanwhile stays in the chat's state and is drawn when it is shown again.
 */
const TurnList = memo(
  function TurnList({
    turns,
    hidden,
    showCompacted,
    onToggleCompacted,
    running,
    busy,
    lastUser,
    plans,
    defaultModel,
    agentMode,
    actions,
  }: TurnListProps) {
    return (
      <>
        {turns.map((turn, i) =>
          turn.summary && i >= hidden ? (
            <CompactCard
              key={turn.id}
              turn={turn}
              shown={showCompacted}
              onToggle={onToggleCompacted}
            />
          ) : i < hidden || (turn.compacted && !showCompacted) ? null : (
            <TurnView
              key={turn.id}
              turn={turn}
              // This answer is still streaming.
              live={turn.role === 'assistant' && Boolean(turn.rid && running.includes(turn.rid))}
              // Last exchange with nothing running: regenerate / continue apply to it.
              last={i === turns.length - 1 && !busy && !turn.compacted}
              canEdit={!busy && i === lastUser}
              // Compacted messages are only for reading (no rewind / review on them).
              idle={!busy && !turn.compacted}
              planState={plans[i]}
              defaultModel={defaultModel}
              agentMode={agentMode}
              actions={actions}
            />
          ),
        )}
      </>
    );
  },
  (a, b) => (!a.visible && !b.visible) || shallow(a, b),
);

/**
 * One chat. Every open chat stays mounted (hidden when not shown), so a chat keeps
 * streaming, running tools and waiting for approvals while the user works in another one.
 */
function ChatSession({ id, pane, split }: { id: string; pane: 0 | 1 | null; split: boolean }) {
  const visible = pane !== null;
  const settings = useStore((s) => s.settings);
  const active = useStore((s) => s.active);
  const models = useStore((s) => s.models);
  const workspace = useStore((s) => s.workspace);
  const meta = useStore((s) => s.chats.find((c) => c.id === id));
  // "Mis bots": the bot this chat talks as (its greeting shows while the chat is empty).
  const chatBot = useStore((s) =>
    meta?.bot ? s.automations?.bots.find((b) => b.id === meta.bot) : undefined,
  );
  const focusedPane = useStore((s) => s.chatFocus);
  const [turns, setTurns] = useState<Turn[]>([]);
  const turnsNow = useRef(turns);
  turnsNow.current = turns;
  const [input, setInput] = useState('');
  // 4.1d: an MCP App of one of this chat's answers asks to send a message (ui/message): it
  // goes to the message box, where the user reads it and sends it (or not).
  useEffect(() => {
    const onAppMessage = (e: Event) => {
      const d = (e as CustomEvent<McpAppMessageDetail>).detail;
      if (!d?.rid || !turnsNow.current.some((x) => x.rid === d.rid)) return;
      setInput((cur) => (cur.trim() ? `${cur}\n\n${d.text}` : d.text));
    };
    window.addEventListener(MCP_APP_MESSAGE, onAppMessage);
    return () => window.removeEventListener(MCP_APP_MESSAGE, onAppMessage);
  }, []);
  /** "Mejorar prompt": working, and the text the user had before (to go back to it). */
  const [improving, setImproving] = useState(false);
  const [beforeImprove, setBeforeImprove] = useState<string | null>(null);
  /** "Compactar chat": the summary is being written; the compacted messages are shown. */
  const [compacting, setCompacting] = useState(false);
  const [showCompacted, setShowCompacted] = useState(false);
  const [images, setImages] = useState<PendingImage[]>([]);
  // A picture dragged over the message box: the box is highlighted as a drop target (F5.4.2).
  const imageDrag = useDragHover(dragHasImage);
  const imagesNow = useRef<PendingImage[]>([]);
  imagesNow.current = images;
  const imagePicker = useRef<HTMLInputElement>(null);
  /** Adds pasted / dropped / picked images (png, jpeg, gif, webp of any size: big ones are shrunk; max 6). */
  const addImages = async (files: File[]) => {
    const ok = files.filter((f) => IMAGE_MIME.includes(f.type));
    if (!ok.length) return false;
    const room = MAX_CHAT_IMAGES - imagesNow.current.length;
    if (room <= 0) {
      toast(t('chatImagesMax', { n: MAX_CHAT_IMAGES }));
      return true;
    }
    // Pictures over the providers' limit are made smaller instead of refused.
    const read = await Promise.all(ok.slice(0, room).map((f) => fitImage(f).catch(() => null)));
    if (read.includes(null)) toast(t('chatImageTooBig'));
    const add = read.filter((x): x is PendingImage => x !== null);
    if (add.length) setImages((cur) => [...cur, ...add].slice(0, MAX_CHAT_IMAGES));
    return true;
  };
  const [includeFile, setIncludeFile] = useState(true);
  const [reasoning, setReasoningState] = useState<ReasoningLevel | ''>(loadReasoning);
  const reasoningNow = useRef(reasoning);
  const setReasoning = (level: ReasoningLevel | '') => {
    reasoningNow.current = level;
    setReasoningState(level);
  };
  /** "Ahorrador de tokens" (one switch for every chat; see shared/tokenSaver.ts). */
  const [saverOn, setSaverOn] = useState(loadSaver);
  const toggleSaver = () => {
    const on = !saverOn;
    setSaverOn(on);
    saveSaver(on);
    toast(t(on ? 'saverOnToast' : 'saverOffToast'));
  };
  /** "Avance de la IA": a pref (main reads it for every answer), switched from the "+" menu. */
  const progressOn = useStore((s) => s.prefs.progressNotes);
  const toggleProgress = () => {
    const on = !progressOn;
    void updatePrefs({ progressNotes: on });
    toast(t(on ? 'progressOnToast' : 'progressOffToast'));
  };
  const chatMode: ChatMode = meta ? modeFrom(meta.mode, meta.agent) : 'agent';
  const agentMode = usesAgent(chatMode);
  const setChatMode = (m: ChatMode, announce = false) => {
    updateChat(id, { mode: m });
    saveChatMode(m);
    if (announce) toast(t('modeToast', { mode: modeLabel(m), hint: modeHint(m) }));
  };
  const setAgentMode = (on: boolean) => setChatMode(on ? (agentMode ? chatMode : 'agent') : 'ask');
  /** "Controlar la compu" (only with the agent; asks once per chat before turning on). */
  const computerOn = Boolean(meta?.computer) && agentMode;
  const toggleComputer = async () => {
    if (computerOn) {
      updateChat(id, { computer: false });
      toast(t('computerOffToast'));
      return;
    }
    const ok = await confirmDialog(t('computerConfirm'), {
      danger: true,
      okLabel: t('computerConfirmOk'),
    });
    if (!ok) return;
    updateChat(id, { computer: true, ...(chatMode === 'plan' ? { mode: 'agent' as const } : {}) });
    toast(t('computerOnToast'));
  };
  /** "Tarea web" (only with the agent): the browser works alone; decisive steps ask. */
  const webTaskOn = Boolean(meta?.webTask) && agentMode;
  const [webTaskOpts, setWebTaskOpts] = useState(loadWebTaskOpts);
  const [webTaskFace, setWebTaskFace] = useState(loadAvatar);
  const chooseWebTaskFace = (id: WebTaskAvatarId) => {
    saveAvatar(id);
    setWebTaskFace(id);
  };
  const toggleWebTask = () => {
    if (webTaskOn) {
      updateChat(id, { webTask: false });
      toast(t('webTaskOffToast'));
      return;
    }
    updateChat(id, { webTask: true, ...(chatMode === 'plan' ? { mode: 'agent' as const } : {}) });
    toast(t('webTaskOnToast'));
  };
  /** The plan being edited before it runs (Fase 3). */
  const [planEdit, setPlanEdit] = useState<Turn | null>(null);
  /** Model of this chat; undefined = the app default for the mode. */
  const chatModel = meta?.model ?? undefined;
  /** "Auto" is the app default (Ajustes → modelo): what a chat without its own model uses. */
  const autoDefault = useStore((s) => s.prefs.autoDefault === true);
  /** What this chat sends: its own model, "auto" when that is the default, or undefined (main resolves). */
  const sentModel =
    chatModel ??
    (autoDefault && !meta?.bot && !(agentMode && settings.roles.agent) ? AUTO_MODEL : undefined);
  /** Requests answering right now (a message sent while others work runs alongside them). */
  const [running, setRunning] = useState<string[]>([]);
  /** The most recent of them (null = idle). */
  const busy = running.at(-1) ?? null;
  const [conversationId, setConversationIdState] = useState<string | undefined>();
  /** Latest conversation id (a message sent alongside must not wait for a render to see it). */
  const conversationNow = useRef<string | undefined>(undefined);
  const setConversationId = (c: string | undefined) => {
    conversationNow.current = c;
    setConversationIdState(c);
    updateChat(id, { conversationId: c });
    remember(c);
  };
  const [changed, setChanged] = useState<string[]>([]);
  /**
   * A saved conversation being opened: `failed` holds the error when it could not be read (shown
   * with "Retry" instead of the turns). Only the latest opening counts (`openSeq`).
   */
  const [opening, setOpening] = useState<{ cid: string; failed?: string } | null>(null);
  const openSeq = useRef(0);
  const showHistory = useStore((s) => s.chatHistoryFor === id);
  const setShowHistory = (v: boolean | ((cur: boolean) => boolean)) => {
    const next = typeof v === 'function' ? v(getState().chatHistoryFor === id) : v;
    setState({ chatHistoryFor: next ? id : null });
  };
  const attachments = useStore((s) => s.chatAttachments);
  /** The "+" menu while open, with the terminals it lists (read when it opens). */
  const [termMenu, setTermMenu] = useState<TerminalSession[] | null>(null);
  /** The requests streaming into their turns, with their event unsubscribe. */
  const runs = useRef(new Map<string, () => void>());
  useEffect(() => {
    for (const requestId of runs.current.keys()) {
      void api()
        .ai.updateChatModel(requestId, {
          model: sentModel,
          reasoning: reasoning || undefined,
        })
        .catch((err: unknown) => toast(errText(err)));
    }
  }, [sentModel, reasoning]);
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const suggestId = useId();
  /** Fase 8: names of the indexed docs, for the "@docs:" menu (loaded on first use). */
  const docNamesRef = useRef<string[]>([]);
  const loadDocNames = async () => {
    try {
      docNamesRef.current = (await api().knowledge.docs()).map((d) => d.name);
    } catch {
      // no docs: the menu just shows nothing
    }
  };
  /** 2.1c: the project's modules for "@wiki:" / "@mapa:" (the cached map, read again after 1 min). */
  const modulesRef = useRef<{ list: MentionModule[]; at: number; loading: boolean }>({
    list: [],
    at: 0,
    loading: false,
  });
  const loadModules = async (): Promise<boolean> => {
    const r = modulesRef.current;
    if (r.loading || Date.now() - r.at < 60_000) return false;
    r.loading = true;
    try {
      const map = await api().knowledge.projectMap();
      r.list = map ? mentionModules(map) : [];
      r.at = Date.now();
      return true;
    } catch {
      return false; // no folder: the menu just shows nothing
    } finally {
      r.loading = false;
    }
  };
  /** 2.3: the project's context collections for "@colección:" (read again after 20 s). */
  const collectionsRef = useRef<{ list: CollectionEntry[]; at: number; loading: boolean }>({
    list: [],
    at: 0,
    loading: false,
  });
  const loadCollections = async (): Promise<boolean> => {
    const r = collectionsRef.current;
    if (r.loading || Date.now() - r.at < 20_000) return false;
    r.loading = true;
    try {
      r.list = await api().collections.list();
      r.at = Date.now();
      return true;
    } catch {
      return false;
    } finally {
      r.loading = false;
    }
  };
  /** 4.1b: resources ("@mcp:") and prompts ("/server:prompt") of the MCP servers (20 s). */
  const mcpRef = useRef<{
    resources: McpResourceView[];
    prompts: McpPromptView[];
    at: number;
    loading: Promise<boolean> | null;
  }>({ resources: [], prompts: [], at: 0, loading: null });
  const loadMcp = (force = false): Promise<boolean> => {
    const r = mcpRef.current;
    if (r.loading) return r.loading;
    if (!force && Date.now() - r.at < 20_000) return Promise.resolve(false);
    r.loading = Promise.all([api().mcp.resources(), api().mcp.prompts()])
      .then(([resources, prompts]) => {
        Object.assign(r, { resources, prompts, at: Date.now() });
        return true;
      })
      .catch(() => false)
      .finally(() => {
        r.loading = null;
      });
    return r.loading;
  };
  /** 4.1b: the MCP resources this chat mentioned, watched for changes. */
  const mcpWatch = useRef(new ResourceWatch()).current;
  useEffect(() => {
    const off = api().on((ev) => {
      if (ev.type === 'mcp:resourceUpdated' && mcpWatch.markUpdated(ev.server, ev.uri))
        toast(t('mcpResourceUpdated', { server: ev.server, uri: ev.uri }));
    });
    return () => {
      off();
      for (const r of mcpWatch.dispose())
        void api()
          .mcp.unwatchResource(r.server, r.uri)
          .catch(() => undefined);
    };
  }, [mcpWatch]);
  /** Fase 1.2b: the other agent sessions for "@backend-de-pagos" (read from the board). */
  const agentsRef = useRef<SluggedAgent[]>([]);
  const loadAgents = async (): Promise<SluggedAgent[]> => {
    try {
      const snap = await api().agents.list();
      const self = snap.self === undefined ? undefined : `chat:${snap.self}:${id}`;
      agentsRef.current = slugAgents(mentionAgentsFromBoard(snap.cards, self));
    } catch {
      // no board (tests): no agents to mention
    }
    return agentsRef.current;
  };
  /**
   * "@agente texto": the text goes to those agents' inboxes as the user's message; this chat
   * shows it and where it went, without asking its own model.
   */
  const relayToAgents = async (
    prompt: string,
    m: AgentMentions,
    fromQueue: boolean,
    /** Regenerate / edit: the turns to continue from. */
    base?: Turn[],
  ) => {
    let results: Awaited<ReturnType<OmniApi['agents']['message']>>;
    try {
      results = await api().agents.message(
        id,
        m.agents.map((a) => a.id),
        m.text,
      );
    } catch (err) {
      toast(errText(err));
      return;
    }
    const names = new Map(m.agents.map((a) => [a.id, a.name]));
    const lines = results.map((r) =>
      r.ok
        ? t(r.active ? 'mentionAgentStep' : 'mentionAgentTurn', { name: r.name })
        : t('mentionAgentFailed', { name: names.get(r.to) ?? r.to, error: r.error }),
    );
    if (!fromQueue) setInput('');
    if (!chatTab(id)?.title) updateChat(id, { title: prompt.trim().split('\n')[0]!.slice(0, 60) });
    stick.current = true;
    const note = lines.join('\n\n');
    setTurns((x) => [
      ...(base ?? x),
      { id: newTurnId(), role: 'user', content: prompt },
      // no model wrote it: no model name on top
      {
        id: newTurnId(),
        role: 'assistant',
        content: note,
        parts: [{ kind: 'text', text: note }],
        model: '',
      },
    ]);
  };
  const [files, setFiles] = useState<string[]>([]);
  /** 2.3: the folders of the project, for "@carpeta/". */
  const folders = useMemo(() => foldersOf(files), [files]);
  const [rulesView, setRulesView] = useState<ActiveRulesView | null>(null);
  const projectRules = useStore((s) => s.prefs.projectRules);
  const fsVersion = useStore((s) => s.fsVersion);
  /** Prompts sent in this session, for ↑ / ↓ in an empty box. */
  const sent = useRef<string[]>([]);
  const sentIdx = useRef(-1);
  /** Messages written while the chat works; sent one by one when each answer ends. */
  const queued = meta?.queued ?? [];
  /** The user pressed Stop: the queue does not go out by itself. */
  const stopped = useRef(false);
  /** Error code of each failed request (a passing one makes the queue retry). */
  const failCodes = useRef(new Map<string, string>());
  /** Requests that came out of the queue (only those are retried by themselves). */
  const queuedRuns = useRef(new Set<string>());
  /** Retries made of the queued message that keeps failing. */
  const retryTries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A retry waiting: when it goes and which one it is (shown above the queue). */
  const [retry, setRetry] = useState<{ at: number; n: number } | null>(null);
  const cancelRetry = () => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    retryTries.current = 0;
    setRetry(null);
  };
  useEffect(() => () => void (retryTimer.current && clearTimeout(retryTimer.current)), []);

  /** This chat works in a folder of its own (not the window's open folder). */
  const ownFolder = meta?.folder && meta.folder !== workspace?.root ? meta.folder : undefined;
  /** A chat in no folder (questions only) does not see the window's open folder either. */
  const noFolder = Boolean(meta?.noFolder);
  const root = noFolder ? undefined : (ownFolder ?? workspace?.root);
  useEffect(() => {
    // "@file" suggestions list the window's folder: not offered for a chat working elsewhere.
    if (!root || ownFolder) {
      setFiles([]);
      return;
    }
    void api()
      .workspace.listFiles()
      .then(setFiles)
      .catch(() => setFiles([]));
  }, [root, ownFolder]);
  /** Files the next message would carry: the rules that apply depend on them (globs, folders). */
  const ruleSources = useMemo(() => {
    const out = new Set<string>();
    if (includeFile && active && !ownFolder && !noFolder) out.add(`file:${active}`);
    for (const a of attachments) if (a.source.startsWith('file:')) out.add(a.source);
    for (const p of mentionedFiles(input, files)) out.add(`file:${p}`);
    return [...out].slice(0, 200);
  }, [includeFile, active, ownFolder, noFolder, attachments, input, files]);
  /** "@name" mentions only matter for rules: keep the request key small. */
  const ruleMentions = useMemo(
    () => [...input.matchAll(/(?:^|\s)(@[\w./-]+)/g)].map((m) => m[1]).join(' '),
    [input],
  );
  useEffect(() => {
    if (!root) {
      setRulesView(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void api()
        .ai.activeRules(ruleSources, ruleMentions, ownFolder)
        .then((v) => live && setRulesView(v))
        .catch(() => live && setRulesView(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [root, ownFolder, fsVersion, projectRules, ruleSources, ruleMentions]);
  /** The project's own "/" commands (.zinarix/commands/*.md) and the user's (~/.zinarix). */
  const [kit, setKit] = useState<AgentKitView | null>(null);
  const [kitTick, setKitTick] = useState(0);
  useEffect(() => {
    let live = true;
    void api()
      .ai.agentKit(noFolder ? undefined : ownFolder)
      .then((v) => live && setKit(v))
      .catch(() => live && setKit(null));
    return () => {
      live = false;
    };
  }, [root, ownFolder, noFolder, fsVersion, kitTick]);
  // 4.3a: a plugin installed, removed, turned on or off changes the "/" commands and skills.
  useEffect(() => {
    const a = api();
    if (typeof a.on !== 'function') return;
    return a.on((ev) => {
      if (ev.type === 'plugins:changed') setKitTick((n) => n + 1);
    });
  }, []);
  const kitCommands = kit?.commands ?? NO_KIT_COMMANDS;
  const kitSkills = kit?.skills ?? NO_KIT_SKILLS;
  // Fase 5: background tasks (worktrees).
  const [tasksOpen, setTasksOpen] = useState(false);
  // "Nueva tarea en segundo plano" (palette, approved plan): this chat opens the form.
  const [taskSeed, setTaskSeed] = useState<NewTaskSeed | null>(null);
  useEffect(() => {
    const onNew = (e: Event) => {
      const d = (e as CustomEvent<NewTaskSeed & { chat?: string }>).detail;
      if (d?.chat && d.chat !== id) return;
      setTaskSeed({ prompt: d?.prompt, model: d?.model, showDiff: d?.showDiff });
      setTasksOpen(true);
    };
    window.addEventListener(NEW_TASK_EVENT, onNew);
    return () => window.removeEventListener(NEW_TASK_EVENT, onNew);
  }, [id]);
  const tasksStatus = useTasks();
  const tasksNow = taskBadge(tasksStatus);
  // F6.2.3: the steps of the computer-control bar, said in this window (once per window).
  useEffect(listenMainAnnouncements, []);
  /** "Nuevo subagente / skill / comando": the file from a template, open in the editor. */
  const createKit = async (kind: KitKind) => {
    const name = { agent: 'nuevo-subagente', skill: 'nueva-skill', command: 'nuevo-comando' }[kind];
    try {
      const path = await api().ai.createKitFile(kind, name, ownFolder);
      setKitTick((n) => n + 1);
      await openFile(path);
      toast(t('kitCreated', { path }));
    } catch (err) {
      toast(errText(err));
    }
  };

  /** Aborts the in-flight requests (if any) and stops listening to their events. */
  const cancelCurrent = () => {
    cancelRetry();
    if (!runs.current.size) return;
    for (const [rid, off] of runs.current) {
      off();
      void api().ai.abort(rid);
    }
    runs.current.clear();
    setRunning([]);
    updateChat(id, { resume: undefined });
  };

  /**
   * Shows a saved conversation; resolves with its turns (null when it could not be read).
   * `at` (2.6): position of a message to show instead of the end ("Retomar desde aquí").
   */
  const loadConversation = async (cid: string, at?: number): Promise<Turn[] | null> => {
    const seq = ++openSeq.current;
    if (at === undefined && pendingJumps.has(cid)) at = pendingJumps.get(cid);
    pendingJumps.delete(cid);
    // The skeleton only when the read is not instant (no flash on a quick open).
    const slow = setTimeout(() => {
      if (openSeq.current === seq) setOpening({ cid });
    }, 120);
    let data: Awaited<ReturnType<OmniApi['ai']['conversation']>>;
    try {
      data = await api().ai.conversation(cid);
    } catch (err) {
      clearTimeout(slow);
      if (openSeq.current !== seq) return null;
      if (turnsNow.current.length) {
        // Another conversation is on screen: it stays, and the failure is a notice.
        setOpening(null);
        toastError(t('chatConvLoadFailed'));
      } else {
        setOpening({ cid, failed: errText(err) });
        // The error is drawn in the chat, so the history (which hides it) closes.
        setShowHistory(false);
      }
      return null;
    }
    clearTimeout(slow);
    // Another conversation (or a new chat) was asked for meanwhile: that one wins.
    if (openSeq.current !== seq) return null;
    setOpening(null);
    if (!data) {
      remember(undefined);
      return null;
    }
    cancelCurrent();
    const loaded = pairTurns(
      data.messages.map((m, n): Turn => {
        const d = (m.display ?? {}) as SavedDisplay;
        const rid = d.request ? { rid: d.request } : {};
        // Saved messages carry no id of their own: conversation + position + time is stable
        // for as long as the conversation is shown.
        const tid = `${data.conversation.id}:${n}:${m.ts}`;
        if (m.role === 'user')
          return {
            id: tid,
            role: 'user',
            content: m.content,
            context: d.context,
            at: m.ts,
            ...rid,
          };
        return {
          ...rid,
          id: tid,
          at: m.ts,
          role: 'assistant',
          content: m.content,
          parts: d.parts?.length ? d.parts : m.content ? [{ kind: 'text', text: m.content }] : [],
          model: d.model ?? m.model ?? undefined,
          meta: d.meta ? metaLine(d.meta) : undefined,
          error: d.error,
          ...(d.stopped ? { stopped: true } : {}),
          notices: d.notices,
          reasoning: d.reasoning,
          ...(d.mode ? { mode: d.mode } : {}),
        };
      }),
    );
    setTurns(loaded);
    setHiddenState(Math.max(0, loaded.length - TURN_PAGE));
    setConversationId(data.conversation.id);
    updateChat(id, { title: data.conversation.title.slice(0, 60) });
    setChanged([]);
    setShowHistory(false);
    stick.current = true;
    if (at !== undefined) jumpIn(loaded, data.conversation.id, at);
    return loaded;
  };

  /** 2.6: the turn of the message at `position` of conversation `cid` (−1: not there). */
  const turnAt = (list: Turn[], cid: string, position: number): number =>
    list.findIndex((x) => x.id.startsWith(`${cid}:${position}:`));

  /**
   * 2.6 "Retomar desde aquí": mounts the turns from that message on (it may sit among the
   * hidden older ones), stops following the end and asks to scroll to it.
   */
  const jumpIn = (list: Turn[], cid: string, position: number): void => {
    const i = turnAt(list, cid, position);
    if (i < 0) return;
    stick.current = false;
    setAtBottom(false);
    setHiddenState((h) => Math.min(h, Math.max(0, i - 1)));
    setJump({ id: list[i]!.id, n: Date.now() });
  };

  /**
   * The app (or the computer) went off while this chat was working on `task`: reopens its
   * conversation and asks the model to go on from where the work stopped.
   */
  const resumeTask = async (task: string, cid: string | undefined, agent: boolean) => {
    let base: Turn[] = [];
    if (cid) {
      const loaded = await loadConversation(cid);
      if (loaded) base = loaded;
    }
    // The cut message was saved without its answer: it travels inside the new prompt instead.
    while (base.at(-1)?.role === 'user') base = base.slice(0, -1);
    updateChat(id, { resume: task });
    toast(t('chatResumed'));
    void send(t('chatResumePrompt', { task }), [], agent, base);
  };

  /**
   * Opens a saved conversation without interrupting anything that is running, in the folder it
   * was saved in (the window opens that folder too).
   */
  const openConversation = (cid: string, project: string | null = null, at?: number) => {
    const there = getState().chats.find((c) => c.conversationId === cid);
    if (there) {
      selectChat(there.id);
      setShowHistory(false);
      if (at !== undefined) handles.get(there.id)?.jump(at);
      return;
    }
    const folder = project && project !== getState().workspace?.root ? project : undefined;
    if (busy) {
      setShowHistory(false);
      if (at !== undefined) pendingJumps.set(cid, at);
      newChat({ conversationId: cid, ...(project ? { folder } : {}) });
      return;
    }
    if (project) updateChat(id, { folder });
    void loadConversation(cid, at);
    selectChat(id);
  };

  // When the chat opens: its saved conversation (reopened after a restart), or the task it
  // was opened for (a handoff, a prompt from the palette). Once, also under StrictMode.
  const opened = useRef(false);
  const onOpen = useEffectEvent(() => {
    if (opened.current) return;
    opened.current = true;
    const m = chatTab(id);
    if (m?.resume) {
      void resumeTask(m.resume, m.conversationId, m.agent);
      return;
    }
    if (m?.conversationId) void loadConversation(m.conversationId);
    const init = m?.initial;
    if (init) {
      updateChat(id, { initial: undefined });
      if (init.send) void send(init.prompt, init.context ?? [], m.agent);
      else {
        setInput(init.prompt);
        setTimeout(() => textarea.current?.focus(), 60);
      }
    }
  });
  useEffect(() => {
    onOpen();
  }, []);
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  // 3.1a: dictation. The text goes where the caret of the box is (or replaces its selection).
  const dictation = useDictation({
    onText: (text) => {
      const el = textarea.current;
      const cur = el?.value ?? '';
      const r = insertDictation(
        cur,
        el?.selectionStart ?? cur.length,
        el?.selectionEnd ?? cur.length,
        text,
      );
      setInput(r.value);
      requestAnimationFrame(() => {
        const t2 = textarea.current;
        if (!t2) return;
        t2.focus();
        t2.setSelectionRange(r.caret, r.caret);
      });
    },
    onEmpty: () => toast(tdict('empty')),
    onError: (kind, err) =>
      toast(
        kind === 'denied'
          ? tdict('denied')
          : tdict(kind === 'mic' ? 'noMic' : 'failed', { e: errText(err) }),
      ),
    // 3.1b: the names of the file open in the editor lead the project hint.
    hint: () => ({ path: getState().active ?? undefined }),
  });
  // 3.2a: "Hablar con el agente". What the user says goes to this chat as a message (the voice
  // model asks through ask_agent; the local fallback sends what whisper heard) and the chat's
  // final answer goes back to be said aloud.
  const voiceAsk = useRef<string | null>(null);
  // 3.2b: while the agent works for a voice request, its progress is said aloud and its
  // approvals are asked aloud (a spoken "sí" answers them with the card's own choices).
  const voiceNarrator = useRef<ProgressNarrator | null>(null);
  const voiceApproval = useRef<string | null>(null);
  const answerVoice = () => {
    const ask = voiceAsk.current;
    if (!ask) return;
    voiceAsk.current = null;
    voiceNarrator.current = null;
    voiceApproval.current = null;
    const last = turnsNow.current.at(-1);
    const text = last?.role === 'assistant' ? last.content.trim() || last.error || '' : '';
    voice.answer(ask, text || tvoice('noAnswer'));
  };
  const voice = useVoiceChat(id, {
    onAsk: (ask, text) => {
      if (handle.current?.busy()) {
        voice.answer(ask, tvoice('busy'));
        return;
      }
      voiceAsk.current = ask;
      voiceNarrator.current = new ProgressNarrator(lang === 'en' ? 'en' : 'es');
      voiceApproval.current = null;
      void send(text);
      // A message that never started (no model, an error before sending) still gets an answer.
      setTimeout(() => {
        if (voiceAsk.current === ask && !handle.current?.busy()) answerVoice();
      }, 2500);
    },
    onError: (kind, err) =>
      toast(
        kind === 'denied'
          ? tvoice('denied')
          : tvoice(kind === 'mic' ? 'noMic' : 'failed', { e: errText(err) }),
      ),
    onStarted: (label) => announce(tvoice('started', { b: label })),
    onEnded: () => {
      voiceAsk.current = null;
      voiceNarrator.current = null;
      voiceApproval.current = null;
      announce(tvoice('ended'));
    },
    // 3.2b: "sí" / "no" / "siempre" said aloud: applied like the buttons of the card, and
    // only when the card offers that choice (approvalPolicy's rule, via approvalChoices).
    onDecision: (callId, d) => {
      const turn = turnsNow.current.find(
        (x) =>
          x.rid &&
          running.includes(x.rid) &&
          x.parts?.some((p) => p.kind === 'tool' && p.id === callId && p.status === 'approval'),
      );
      const step = turn?.parts?.find((p): p is ToolStep => p.kind === 'tool' && p.id === callId);
      if (!turn || !step) return;
      if (!approvalChoices({ name: step.name, noAlways: step.preview?.noAlways }).includes(d))
        return;
      if (voiceApproval.current === callId) voiceApproval.current = null;
      decide(callId, d, turn.rid);
      announce(
        tvoice('decided', {
          d: tvoice(d === 'approve' ? 'dApprove' : d === 'always' ? 'dAlways' : 'dDeny'),
        }),
      );
    },
    onStopAgent: () => {
      stop();
      announce(tvoice('stopped'));
    },
  });
  /** 3.2b: what the agent of a voice request did, and what it asks, said aloud. */
  const voiceSteps = useEffectEvent(() => {
    const narrator = voiceNarrator.current;
    if (!voice.live || !voiceAsk.current || !narrator) return;
    const turn = turnsNow.current.findLast(
      (x) => x.role === 'assistant' && x.rid && running.includes(x.rid),
    );
    const steps = (turn?.parts ?? []).filter((p): p is ToolStep => p.kind === 'tool');
    const waiting = steps.find((p) => p.status === 'approval' && p.name !== 'ask_user');
    const asked = voiceApproval.current;
    if (asked && waiting?.id !== asked) {
      voiceApproval.current = null;
      voice.approvalDone(asked);
    }
    if (waiting) {
      if (voiceApproval.current === waiting.id) return;
      voiceApproval.current = waiting.id;
      const l = lang === 'en' ? 'en' : 'es';
      // "Ya cambié 3 archivos. ¿Corro las pruebas?" (the progress only if not said yet).
      const done = narrator.unsaid(steps.filter((p) => p.id !== waiting.id));
      narrator.mark(steps);
      voice.approval(
        waiting.id,
        [done, actionQuestion(waiting, l)].filter(Boolean).join(' '),
        approvalChoices({ name: waiting.name, noAlways: waiting.preview?.noAlways }),
      );
      return;
    }
    const said = narrator.next(steps);
    if (said) voice.narrate(said);
  });
  useEffect(() => voiceSteps(), [turns, voice.live]);
  // A step that ended too soon after the last thing said is told a little later.
  useEffect(() => {
    if (voice.snap.state !== 'working') return;
    const t = setInterval(() => voiceSteps(), 2000);
    return () => clearInterval(t);
  }, [voice.snap.state]);
  /** Ctrl+Space is being held: releasing Space or Ctrl ends the dictation. */
  const dictHold = useRef(false);
  const stopDictation = dictation.stop;
  useEffect(() => {
    const end = () => {
      if (!dictHold.current) return;
      dictHold.current = false;
      stopDictation();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ' || e.key === 'Control') end();
    };
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', end);
    };
  }, [stopDictation]);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  // Long conversations (C5): only the last turns are mounted; older ones come back as the
  // reader scrolls up. `hidden` counts the turns left out at the start.
  const [hiddenState, setHiddenState] = useState(0);
  /** 2.6: a message to bring into view and focus (n makes the same one jump again). */
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null);
  const hidden = hiddenTurns(hiddenState, turns.length, atBottom);
  if (hidden !== hiddenState) setHiddenState(hidden);
  // Distance to the end of the chat when older turns were asked for: kept after they mount, so
  // the text being read does not move.
  const growFrom = useRef<number | null>(null);
  const earlier = (): void => {
    const el = scroller.current;
    if (!el || hidden === 0 || growFrom.current !== null) return;
    growFrom.current = el.scrollHeight - el.scrollTop;
    stick.current = false;
    setAtBottom(false);
    setHiddenState(showEarlier(hidden));
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || growFrom.current === null) return;
    el.scrollTop = el.scrollHeight - growFrom.current;
    growFrom.current = null;
  }, [hidden]);
  // The input grows with its content (up to ~12 lines) instead of scrolling inside 3 rows.
  /** Width the box had when its height was last fitted. */
  const fitWidth = useRef(0);
  const fitInput = useCallback((): void => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = 'auto';
    // Measured while the chat is hidden (panel closed, another tab) scrollHeight is 0: keep
    // the natural 3 rows instead of collapsing the box until the next keystroke.
    const h = el.scrollHeight;
    if (h > 0) el.style.height = `${Math.min(h, 260)}px`;
    fitWidth.current = el.clientWidth;
  }, []);
  useLayoutEffect(() => {
    fitInput();
  }, [input, fitInput]);
  // The chat moves between the center and the side panel: fit again when its width changes.
  // One observer for the life of the chat, not one per keystroke.
  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== fitWidth.current) fitInput();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitInput]);

  // F5.3.3: follows the end while the reader is near it (nearEnd, 80 px), with a direct
  // scrollTop in the same frame the batch of tokens was drawn (no smooth scrolling).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [turns]);

  // 2.6 "Retomar desde aquí": once the message is mounted, it comes into view, takes the focus
  // (the reader's keys go on from there) and is marked for a moment.
  useEffect(() => {
    if (!jump || !visible) return;
    const el = scroller.current?.querySelector<HTMLElement>(
      `[data-turn-id="${CSS.escape(jump.id)}"]`,
    );
    if (!el) return;
    stick.current = false;
    el.scrollIntoView({ block: 'start' });
    el.focus({ preventScroll: true });
    el.classList.add('turn-found');
    setTimeout(() => el.classList.remove('turn-found'), 2600);
    setJump(null);
  }, [jump, visible, hidden]);

  // A hidden chat cannot scroll: once shown (e.g. opened in the split pane) it catches up.
  useEffect(() => {
    if (!visible) return;
    const el = scroller.current;
    if (!el) return;
    if (stick.current) el.scrollTop = el.scrollHeight;
    setAtBottom(nearEnd(el));
  }, [visible]);

  const send = async (
    prompt: string,
    extra: ChatContext[] = [],
    forceAgent = false,
    /** Turns to continue from (regenerate / edit drop the last exchange). */
    base?: Turn[],
    /** A queued message: what the user is typing meanwhile stays in the box. */
    fromQueue = false,
    /** Fase 3: this request's mode instead of the chat's (an approved plan runs as agent). */
    modeOverride?: ChatMode,
    /** Fase 1.7a: "/meta": the checks main runs until they pass (or a limit). */
    goal?: GoalSpec,
    /** Modo Fases: sent without the earlier turns (a new agent session, a small context). */
    fresh = false,
  ) => {
    if (!prompt.trim()) return;
    setShowHistory(false);
    setSuggest(null);
    if (sent.current[sent.current.length - 1] !== prompt) sent.current.push(prompt);
    sentIdx.current = -1;
    // Fase 1.2b: "@agente texto" is for that agent (its inbox); "@agente" in the middle of a
    // message tells this chat's model who that is.
    const toAgents = prompt.includes('@') ? parseAgentMentions(prompt, await loadAgents()) : null;
    if (toAgents?.direct && !modeOverride && !imagesNow.current.length) {
      await relayToAgents(prompt, toAgents, fromQueue, base);
      return;
    }
    if (toAgents?.agents.length)
      extra = [
        ...extra,
        {
          source: `agents:${toAgents.agents.map((a) => a.slug).join(' ')}`,
          content: agentMentionContext(toAgents.agents),
        },
      ];
    const pending = getState().chatAttachments;
    const mentions = await mentionContext(prompt, files, mcpWatch);
    // 4.1b: the MCP resources mentioned before that changed since go along again.
    mentions.push(
      ...(await staleResourceContext(mcpWatch, mentions, (server, uri) =>
        api().mcp.readResource(server, uri),
      )),
    );
    // A normal chat (no folder) never carries the open file.
    const fileCtx = includeFile && !noFolder ? currentFileContext() : [];
    const context = [
      ...extra,
      ...pending,
      ...mentions,
      ...fileCtx.filter((c) => !mentions.some((m) => m.source === c.source)),
    ];
    if (pending.length) setState({ chatAttachments: [] });
    // Queued messages keep the images for the message being typed.
    const sentImages = fromQueue ? [] : imagesNow.current;
    if (sentImages.length) setImages([]);
    if (!chatTab(id)?.title) updateChat(id, { title: prompt.trim().split('\n')[0]!.slice(0, 60) });
    const turns = base ?? turnsNow.current;
    if (base) setTurns(base);
    const history = fresh
      ? []
      : chatHistory(turns, (rid) => runs.current.has(rid), compactedHistory, MAX_HISTORY);
    // Sent alongside a first message whose conversation is not known yet: wait for it, so both
    // land in the same conversation.
    for (let i = 0; i < 60 && runs.current.size && !conversationNow.current; i++)
      await new Promise((ok) => setTimeout(ok, 50));
    // Modo Fases: the agent forgets the earlier subphases too (its own transcript), so each one
    // starts a new session instead of carrying the whole run.
    if (fresh && conversationNow.current)
      await api()
        .ai.resetContext(conversationNow.current)
        .catch(() => undefined);
    const requestId = newRequestId();
    // A queued message, or one sent while others wait in the queue: retried on passing errors.
    if (fromQueue || (chatTab(id)?.queued.length ?? 0) > 0) queuedRuns.current.add(requestId);
    // Agent mode also works without a folder (system, network, browser and security tools).
    const runMode: ChatMode = modeOverride ?? (forceAgent && !agentMode ? 'agent' : chatMode);
    const useAgent = forceAgent || usesAgent(runMode);
    const agentRun = runMode === 'ask' ? 'agent' : runMode;
    stick.current = true;
    setTurns((x) => [
      ...x,
      {
        id: newTurnId(),
        role: 'user',
        content: prompt,
        at: Date.now(),
        context: context.map((c) => c.source),
        ...(sentImages.length
          ? {
              images: sentImages.map((im) => `data:${im.mediaType};base64,${im.data}`),
              // F6.4.4: each one named by its file and the user's description.
              imageAlts: sentImages.map((im) => imageAlt(im.name, im.desc)),
            }
          : {}),
        rid: requestId,
      },
      {
        id: newTurnId(),
        role: 'assistant',
        content: '',
        parts: [],
        rid: requestId,
        at: Date.now(),
        ...(useAgent && agentRun === 'plan' ? { mode: 'plan' as const } : {}),
      },
    ]);
    if (!fromQueue) {
      setInput('');
      setBeforeImprove(null);
    }
    setRunning((r) => [...r, requestId]);
    // Kept until the answer ends, so a shutdown in between is continued on the next start (a
    // resumed task keeps its original message, not the "go on" prompt).
    updateChat(id, { resume: chatTab(id)?.resume ?? prompt });

    // Each request writes into its own answer (others may be streaming below it); the changes
    // of one frame go in as a single render, drawn (and scrolled) inside that same frame.
    const { push: update, flush } = batcher((fns) => {
      // Cancelled meanwhile (stop, another conversation): its leftovers are dropped.
      if (!runs.current.has(requestId)) return;
      flushSync(() => setTurns((x) => applyUpdates(x, requestId, fns)));
    });

    const finish = () => {
      flush();
      off();
      // Cancelled (new chat, another conversation): leave the chat alone.
      if (!runs.current.delete(requestId)) return;
      // F6.2.2: "Respuesta lista" (naming the chat when it is not the one in use), or the error.
      announceAnswerEnd(
        turnsNow.current.find((x) => x.rid === requestId && x.role === 'assistant'),
        focusedChat() === id ? undefined : chatTab(id)?.title || undefined,
      );
      setRunning((r) => r.filter((x) => x !== requestId));
      if (!runs.current.size) updateChat(id, { resume: undefined });
      void refreshSettings();
      // Only the chat the user is in takes the cursor back (not one finishing in the background).
      const el = document.activeElement;
      if (focusedChat() === id && (!el || el === document.body)) textarea.current?.focus();
    };
    const off = api().on((ev) => {
      if (ev.type !== 'chat' || ev.requestId !== requestId) return;
      // Events of a request that was cancelled or replaced must not touch the current turns.
      if (!runs.current.has(requestId)) return;
      const e: ChatEventView = ev.event;
      const change = eventUpdate(e, metaLine);
      if (change) update(change);
      switch (e.type) {
        case 'conversation':
          setConversationId(e.id);
          break;
        case 'start':
          if (e.conversationId) setConversationId(e.conversationId);
          // F6.2.2: "<model> está respondiendo", only in the chat the user is in.
          if (focusedChat() === id) announceAnswerStart(`${e.provider}/${e.model}`);
          break;
        case 'file_changed':
          void reloadFromDisk(e.path);
          if (e.open) void openFile(e.path).catch(() => undefined);
          setChanged((c) => (c.includes(e.path) ? c : [...c, e.path]));
          break;
        case 'cost':
          finish();
          break;
        case 'error':
          failCodes.current.set(requestId, e.code);
          finish();
          break;
      }
    });
    runs.current.set(requestId, off);
    try {
      await api().ai.chat(requestId, {
        agent: useAgent,
        ...(useAgent ? { mode: agentRun } : {}),
        ...(useAgent && meta?.computer ? { computer: true, uiLang: lang } : {}),
        ...(useAgent && meta?.webTask ? { webTask: true, webTaskOpts: loadWebTaskOpts() } : {}),
        // This chat's own model, "auto" when Auto is the default, or (undefined) the one main
        // resolves for the role.
        model:
          chatTab(id)?.model ??
          (getState().prefs.autoDefault === true &&
          !meta?.bot &&
          !(useAgent && getState().settings.roles.agent)
            ? AUTO_MODEL
            : undefined),
        history,
        prompt,
        context,
        conversationId: conversationNow.current,
        folder: ownFolder,
        noFolder: noFolder || undefined,
        ...(meta?.bot ? { bot: meta.bot } : {}),
        reasoning: reasoningNow.current || undefined,
        ...(saverOn ? { saver: true } : {}),
        ...(goal && useAgent ? { goal } : {}),
        // Fase 1.1b: every turn of this tab is the same card of the agents board.
        tab: { id, title: chatTab(id)?.title || undefined },
        ...(sentImages.length
          ? { images: sentImages.map(({ mediaType, data }) => ({ mediaType, data })) }
          : {}),
      });
    } catch (err) {
      // The request never reached the model (validation, IPC failure): show it and unlock the input.
      if (!runs.current.has(requestId)) return;
      update((turn) => ({
        ...turn,
        error: errText(err),
      }));
      finish();
    }
  };

  /** Modo Fases: a .md of changes split into phases and subphases, run one per message. */
  const phases = usePhases({
    // Its files are read and saved through the window's folder.
    root: ownFolder ? undefined : root,
    chatMode,
    send: (prompt, context, mode, fresh) =>
      void send(prompt, context, false, undefined, true, mode, undefined, fresh),
  });

  /** Empties this chat (a new conversation in the same tab). */
  const resetChat = () => {
    openSeq.current++;
    setOpening(null);
    cancelCurrent();
    setTurns([]);
    setConversationId(undefined);
    updateChat(id, { title: '' });
    setChanged([]);
    setShowHistory(false);
  };

  // What the rest of the UI can do with this chat (the latest closures, every render).
  const handle = useRef<ChatHandle | null>(null);
  handle.current = {
    send: (prompt, context, forceAgent) => void send(prompt, context ?? [], Boolean(forceAgent)),
    busy: () => busy !== null,
    abort: () => cancelCurrent(),
    focus: () => textarea.current?.focus(),
    setAgent: setAgentMode,
    load: (cid) => void loadConversation(cid),
    reset: resetChat,
    stop: () => stop(),
    decide: (toolCallId, d) => decide(toolCallId, d),
    view: () => phoneTurns(turnsNow.current),
    turns: () => turnsNow.current,
    jump: (position) => {
      if (conversationId) jumpIn(turnsNow.current, conversationId, position);
    },
  };
  useEffect(() => {
    const proxy: ChatHandle = {
      send: (...a) => handle.current!.send(...a),
      busy: () => handle.current!.busy(),
      abort: () => handle.current!.abort(),
      focus: () => handle.current!.focus(),
      setAgent: (on) => handle.current!.setAgent(on),
      load: (cid) => handle.current!.load(cid),
      reset: () => handle.current!.reset(),
      stop: () => handle.current!.stop(),
      decide: (...a) => handle.current!.decide(...a),
      view: () => handle.current!.view(),
      turns: () => handle.current!.turns!(),
      jump: (position) => handle.current!.jump(position),
    };
    handles.set(id, proxy);
    return () => {
      if (handles.get(id) === proxy) handles.delete(id);
    };
  }, [id]);

  /** Sends the first queued message (by itself when an answer ends, or by hand). */
  const sendQueued = () => {
    const [next, ...rest] = chatTab(id)?.queued ?? [];
    if (next === undefined || busy) return;
    // Sent by hand: a retry that was waiting is dropped.
    if (retryTimer.current) cancelRetry();
    updateChat(id, { queued: rest });
    void send(next, [], false, undefined, true);
  };
  /** 3.2a: the answer to what was asked by voice goes back to be said aloud. */
  const voiceFinished = useEffectEvent(() => answerVoice());
  const onFinished = useEffectEvent(() => {
    const byUser = stopped.current;
    stopped.current = false;
    {
      const all = turnsNow.current;
      const last = all.at(-1);
      const user = last?.rid ? all.find((x) => x.role === 'user' && x.rid === last.rid) : undefined;
      // A message of Modo Fases: its panel decides what goes next (no queue retries).
      if (
        last?.role === 'assistant' &&
        phases.onFinished(user?.content, last.content, Boolean(last.error), byUser)
      ) {
        cancelRetry();
        return;
      }
    }
    const last = turnsNow.current.at(-1);
    // Stopped (by the user, or from the computer-control bar): the queue waits.
    if (byUser || (last?.role === 'assistant' && last.stopped)) {
      cancelRetry();
      return;
    }
    if (!last?.error) {
      retryTries.current = 0;
      sendQueued();
      return;
    }
    // A queued message failed for a passing reason (network, overloaded provider): it is
    // retried by itself after a while. Other errors, or too many tries: the queue waits.
    const rid = last.rid;
    const code = rid ? failCodes.current.get(rid) : undefined;
    const fromQueue = Boolean(rid && queuedRuns.current.has(rid));
    const prompt = turnsNow.current.find((x) => x.role === 'user' && x.rid === rid)?.content;
    const wait = fromQueue && prompt ? queueRetryDelay(code, retryTries.current) : null;
    if (wait === null) {
      cancelRetry();
      return;
    }
    retryTries.current++;
    setRetry({ at: Date.now() + wait, n: retryTries.current });
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      setRetry(null);
      if (handles.get(id)?.busy()) return;
      // Nothing was done in the failed run: it is replaced. Steps were taken: it stays in
      // view (with its error) and the message goes again below it.
      const didWork = last.parts?.some((p) => p.kind === 'tool' && p.status === 'ok');
      const base = didWork ? undefined : turnsNow.current.filter((x) => x.rid !== rid);
      void send(prompt!, [], false, base, true);
    }, wait);
  });

  // The tab strip shows what each chat is doing.
  const waiting = useMemo(
    () =>
      turns.some(
        (x) =>
          x.rid &&
          running.includes(x.rid) &&
          x.parts?.some((p) => p.kind === 'tool' && p.status === 'approval'),
      ),
    [turns, running],
  );
  const wasBusy = useRef(false);
  useEffect(() => {
    const finished = wasBusy.current && !busy;
    wasBusy.current = Boolean(busy);
    updateChat(id, {
      busy: Boolean(busy),
      waiting,
      ...(finished && !isChatVisible(id) ? { unread: true } : {}),
    });
    if (finished) {
      voiceFinished();
      onFinished();
    }
  }, [id, busy, waiting]);
  // The phone remote follows the chat being looked at.
  useEffect(() => {
    if (id === focusedChat()) pushToPhone();
  }, [id, turns, busy]);

  /** Sends one answer of this chat to another AI, in a new chat (the user reviews and sends). */
  const handoff = (turn: Turn) => {
    const quoted = turn.content
      .trim()
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n');
    setState({
      modal: {
        kind: 'models',
        pick: {
          title: t('chatHandoff'),
          current: null,
          onPick: (ref) => {
            if (!ref) return;
            // Handing a conversation to another AI is part of the agents: every plan.
            newChat(
              {
                model: ref,
                agent: agentMode,
                initial: { prompt: `${t('chatHandoffPrompt')}\n\n${quoted}`, send: false },
              },
              true,
            );
          },
        },
      },
    });
  };

  const pickModel = () =>
    setState({
      modal: {
        kind: 'models',
        pick: {
          title: t('chatModelFor'),
          current: meta?.model ?? null,
          onPick: (ref) => updateChat(id, { model: ref }),
        },
      },
    });

  /** Index of the last user turn (the exchange regenerate / edit replace). */
  const lastUserIndex = () => {
    for (let i = turns.length - 1; i >= 0; i--) {
      const x = turns[i]!;
      // Compacted messages are no longer the exchange to edit or regenerate.
      if (x.summary) return -1;
      if (x.role === 'user' && !x.compacted) return i;
    }
    return -1;
  };

  const regenerate = async () => {
    const i = lastUserIndex();
    if (i < 0 || busy) return;
    if (conversationId) await api().ai.resetContext(conversationId);
    void send(turns[i]!.content, [], false, turns.slice(0, i));
  };

  const editLast = async () => {
    const i = lastUserIndex();
    if (i < 0 || busy) return;
    if (conversationId) await api().ai.resetContext(conversationId);
    setInput(turns[i]!.content);
    setTurns(turns.slice(0, i));
    setTimeout(() => textarea.current?.focus(), 30);
  };

  const continueLast = () => {
    if (busy) return;
    void send(t('chatContinuePrompt'));
  };

  const quoteTurn = (turn: Turn) => {
    const text = turn.content.trim().split('\n').slice(0, 12).join('\n');
    const quoted = text
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n');
    setInput((cur) => `${quoted}\n\n${cur}`);
    setTimeout(() => {
      const el = textarea.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 20);
  };

  const attachFile = () => {
    const el = textarea.current;
    const caret = el?.selectionStart ?? input.length;
    const before = input.slice(0, caret);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    const next = `${before}${pad}@${input.slice(caret)}`;
    setInput(next);
    const at = before.length + pad.length + 1;
    setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(at, at);
      updateSuggest(next, at);
    }, 10);
  };

  /** Runs a "/" command; returns true when it was handled without sending text. */
  const runSlash = (text: string): Promise<boolean> =>
    runSlashCommand(text, {
      commands: kitCommands,
      skills: kitSkills,
      files,
      busy: busy !== null,
      root,
      ownFolder,
      mcpPrompts: () => loadMcp(true).then(() => mcpRef.current.prompts),
      clearInput: () => {
        setInput('');
        setSuggest(null);
      },
      send: (prompt, agent) => void send(prompt, [], agent),
      // A goal edits: it runs as the agent even in plain chat or plan mode.
      sendGoal: (prompt, goal) =>
        void send(
          prompt,
          [],
          true,
          undefined,
          false,
          chatMode === 'ask' || chatMode === 'plan' ? 'agent' : chatMode,
          goal,
        ),
      resetChat,
      setAgentMode,
      setChatMode,
      openPhases: (path) => void phases.open(path),
      pickPhases: () => phases.setPicker(true),
      compact: () => void compactChat(),
    });

  /**
   * Fase 1.7b: "Hasta que pasen las pruebas": a goal (1.7a) whose check is the project's
   * tests, run by the Test Explorer. What is in the box goes along as the instruction.
   */
  const untilTests = () => {
    const text = input.trim();
    const title = `🧪 ${t('untilTests')}`;
    setInput('');
    setSuggest(null);
    void send(
      text ? `${title}\n\n${text}` : title,
      [],
      true,
      undefined,
      false,
      chatMode === 'ask' || chatMode === 'plan' ? 'agent' : chatMode,
      {
        condition: text ? `${text} (${t('untilTestsCondition')})` : t('untilTestsCondition'),
        commands: [],
        tests: true,
        ...GOAL_DEFAULTS,
      },
    );
  };

  /** What the "/" and "@" menu lists; `load` asks for the lists that arrive later. */
  const suggestSource = (load: boolean): SuggestSource => ({
    commands: kitCommands,
    skills: kitSkills,
    files,
    docNames: docNamesRef.current,
    loadDocs: load ? () => void loadDocNames() : () => undefined,
    agents: agentsRef.current,
    modules: modulesRef.current.list,
    collections: collectionsRef.current.list,
    folders,
    mcpResources: mcpRef.current.resources,
    mcpPrompts: mcpRef.current.prompts,
    ...(load
      ? {
          loadMcp: () => void loadMcp().then((got) => got && reopenSuggest()),
          loadAgents: () => void loadAgents().then(reopenSuggest),
          loadModules: () => void loadModules().then((got) => got && reopenSuggest()),
          loadCollections: () => void loadCollections().then((got) => got && reopenSuggest()),
        }
      : {}),
  });
  /** A list arrived after the first keystroke: show it in the open "@" menu. */
  const reopenSuggest = () => {
    const el = textarea.current;
    const left = el?.value.slice(0, el.selectionStart) ?? '';
    // "@…" menus, and the "/" menu (4.1b: the MCP prompts arrive after the first keystroke)
    if (el && (/(^|\s)@[^\s@]*$/.test(left) || /^\/\S*$/.test(left)))
      setSuggest(suggestFor(el.value, el.selectionStart, suggestSource(false)));
  };
  /** Opens the "/" or "@" menu for the text left of the caret. */
  const updateSuggest = (value: string, caret: number) =>
    setSuggest(suggestFor(value, caret, suggestSource(true)));

  const pickSuggest = (s: Suggest, i = s.index) => {
    const item = s.items[i];
    if (!item) return;
    const insert = s.kind === 'slash' ? `/${item.id} ` : (item.insert ?? `@${item.id} `);
    const next = input.slice(0, s.from) + insert + input.slice(s.to);
    setInput(next);
    setSuggest(null);
    const caret = s.from + insert.length;
    setTimeout(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(caret, caret);
      // "@colección:", "@wiki:", "@docs:" wait for a name: show the names right away.
      if (insert.endsWith(':')) updateSuggest(next, caret);
    }, 0);
  };

  const submit = async () => {
    if (await runSlash(input)) return;
    // Still working: the message runs alongside (the answers stream at the same time).
    void send(input);
  };

  /** Rewrites what is in the box with the chat's model; the user reviews it before sending. */
  const improvePrompt = async () => {
    const original = input;
    if (!original.trim() || improving) return;
    setImproving(true);
    try {
      const model = chatModel ?? (agentMode ? settings.roles.agent : undefined);
      const better = await api().ai.improvePrompt(original, model ?? undefined);
      // The user kept typing meanwhile: their text wins.
      if (textarea.current && textarea.current.value !== original) return;
      setBeforeImprove(original);
      setInput(better);
      toast(t('chatImproveDone'));
      setTimeout(() => textarea.current?.focus(), 30);
    } catch (err) {
      toast(errText(err));
    } finally {
      setImproving(false);
    }
  };

  /**
   * "Compactar chat": another request (answers in progress go on) writes one summary of the
   * conversation without repetitions; it replaces those messages as what the AI reads from
   * now on. The exchanges still running are left out and stay as they are.
   */
  const compactChat = async () => {
    if (compacting) return;
    const take = compactable(turnsNow.current, runs.current);
    if (take.filter((x) => !x.summary).length < 2) {
      toast(t('chatCompactNothing'));
      return;
    }
    setCompacting(true);
    try {
      const model = chatModel ?? (agentMode ? settings.roles.agent : undefined);
      const messages = take.flatMap((x) =>
        x.summary ? compactedHistory(x.content) : [{ role: x.role, content: x.content }],
      );
      const summary = await api().ai.compactChat(messages, model ?? undefined);
      const ids = new Set(take.map((x) => x.id));
      const count = take.reduce((n, x) => n + (x.summary ? (x.summaryOf ?? 0) : 1), 0);
      // Another conversation was opened meanwhile: nothing of it to compact.
      if (!turnsNow.current.some((x) => ids.has(x.id))) return;
      setTurns((cur) => {
        let at = -1;
        const next = cur.map((x, i) => {
          if (!ids.has(x.id)) return x;
          at = i;
          return { ...x, compacted: true };
        });
        if (at < 0) return cur;
        next.splice(at + 1, 0, {
          id: newTurnId(),
          role: 'assistant',
          content: summary,
          summary: true,
          summaryOf: count,
        });
        return next;
      });
      setShowCompacted(false);
      // Agent mode keeps its own transcript: dropped now, or when the answer in progress ends.
      const cid = conversationNow.current;
      if (cid) await api().ai.resetContext(cid, true);
      toast(t('chatCompactDone', { n: count }));
    } catch (err) {
      toast(errText(err));
    } finally {
      setCompacting(false);
    }
  };

  /** Puts what is in the box in the queue: it goes out by itself when the answers end. */
  const enqueue = () => {
    if (!input.trim()) return;
    updateChat(id, { queued: [...queued, input] });
    setInput('');
  };

  /** Runs what is in the box in a new chat (same model, mode and folder) alongside this one. */
  const sendParallel = () => {
    if (!input.trim()) return;
    const opened = newParallelChat(id, {
      model: meta?.model ?? null,
      agent: agentMode,
      folder: meta?.folder,
      noFolder: meta?.noFolder,
      initial: { prompt: input, send: true },
    });
    if (opened) setInput('');
  };

  /** Stops the running answers; queued messages wait until the user sends them. */
  const stop = () => {
    // A retry waiting to go is called off too.
    if (retryTimer.current) cancelRetry();
    if (!busy) return;
    stopped.current = true;
    for (const rid of running) void api().ai.abort(rid);
  };

  // Shift+Tab leaves the box when the focus came in from Tab / F6 (passThrough.ts).
  const passThrough = useRef(passThroughTracker());
  const onInputKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // 3.1a: hold Ctrl+Space to dictate; Esc cancels a dictation in progress.
    if (
      e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey &&
      !e.metaKey &&
      (e.code === 'Space' || e.key === ' ')
    ) {
      e.preventDefault();
      if (!e.repeat && dictation.state === 'idle' && !voice.live) {
        dictHold.current = true;
        void dictation.start();
      }
      return;
    }
    if (e.key === 'Escape' && dictation.state !== 'idle') {
      e.preventDefault();
      dictHold.current = false;
      dictation.abort();
      return;
    }
    if (e.key === 'Escape' && voice.live && !suggest) {
      e.preventDefault();
      voice.stop();
      return;
    }
    // F6.1.4: change mode, stop and send in parallel use the keys of Settings → Shortcuts.
    const local = localCommandFor(e.nativeEvent, 'chat');
    // F6.2.2: Alt+↑ / Alt+↓ / Alt+End (before ↑ / ↓ walk through the prompts sent before).
    if (!suggest && runTurnCommand(local, e.currentTarget)) {
      e.preventDefault();
      return;
    }
    if (local === 'chat.cycleMode' && !suggest && !passThrough.current.passing) {
      e.preventDefault();
      setChatMode(nextMode(chatMode), true);
      return;
    }
    if (local === 'chat.stop' && busy && !suggest) {
      e.preventDefault();
      stop();
      return;
    }
    if (suggest) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = suggest.items.length;
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setSuggest({ ...suggest, index: (suggest.index + d + n) % n });
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        // A complete "/command" + Enter runs it right away.
        const item = suggest.items[suggest.index];
        if (e.key === 'Enter' && suggest.kind === 'slash' && item && input.trim() === `/${item.id}`)
          return void submit();
        pickSuggest(suggest);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSuggest(null);
        return;
      }
    }
    // ↑ / ↓ in an empty (or recalled) box walk through the prompts sent before.
    const recalled = sentIdx.current >= 0 && input === sent.current[sentIdx.current];
    if (
      (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
      (!input || recalled) &&
      sent.current.length
    ) {
      e.preventDefault();
      const n = sent.current.length;
      let i = sentIdx.current < 0 ? n : sentIdx.current;
      i = e.key === 'ArrowUp' ? Math.max(0, i - 1) : i + 1;
      if (i >= n) {
        sentIdx.current = -1;
        setInput('');
      } else {
        sentIdx.current = i;
        setInput(sent.current[i]!);
      }
      return;
    }
    if (local === 'chat.sendParallel') {
      e.preventDefault();
      sendParallel();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  /** Answers an approval; `rid` is the answer it belongs to (several may be running). */
  const decide = (toolCallId: string, d: ToolDecision, rid?: string) => {
    // ask_user waits for an answer (QuestionCard), never for approve / deny (e.g. a shortcut).
    if (
      turnsNow.current.some((x) =>
        x.parts?.some((p) => p.kind === 'tool' && p.id === toolCallId && p.name === 'ask_user'),
      )
    )
      return;
    const asks = (turn: Turn) =>
      turn.role === 'assistant' &&
      turn.parts?.some((p) => p.kind === 'tool' && p.id === toolCallId && p.status === 'approval');
    const owner =
      rid ?? turnsNow.current.find((x) => x.rid && running.includes(x.rid) && asks(x))?.rid;
    if (!owner || !running.includes(owner)) return;
    void api().ai.toolDecision(owner, toolCallId, d);
    // The card leaves the approval state right away (a long command or a helper AI may
    // run for minutes); its result updates it again when it arrives.
    setTurns((x) =>
      x.map((turn) =>
        turn.role === 'assistant' && turn.rid === owner
          ? {
              ...turn,
              parts: (turn.parts ?? []).map((p) =>
                p.kind === 'tool' && p.id === toolCallId && p.status === 'approval'
                  ? { ...p, status: d === 'deny' ? 'error' : 'running' }
                  : p,
              ),
            }
          : turn,
      ),
    );
  };

  /** Answers an ask_user question (Fase 3); null = let the agent decide. */
  const answer = (toolCallId: string, a: string[] | null, rid?: string) => {
    const owner =
      rid ??
      turnsNow.current.find(
        (x) =>
          x.rid &&
          running.includes(x.rid) &&
          x.parts?.some((p) => p.kind === 'tool' && p.id === toolCallId),
      )?.rid;
    if (!owner || !running.includes(owner)) return;
    void api().ai.answerQuestion(owner, toolCallId, a);
    setTurns((x) =>
      x.map((turn) =>
        turn.role === 'assistant' && turn.rid === owner
          ? {
              ...turn,
              parts: (turn.parts ?? []).map((p) =>
                p.kind === 'tool' && p.id === toolCallId && p.status === 'approval'
                  ? { ...p, status: 'running' }
                  : p,
              ),
            }
          : turn,
      ),
    );
  };

  /** The plan of an answer: its last block of text (what came before is the investigation). */
  const planOf = (turn: Turn) =>
    [...(turn.parts ?? [])]
      .reverse()
      .find((p): p is { kind: 'text'; text: string } => p.kind === 'text' && Boolean(p.text.trim()))
      ?.text.trim() ?? turn.content.trim();
  const markPlan = (turn: Turn, plan: 'approved' | 'rejected') =>
    setTurns((x) => x.map((y) => (y.id === turn.id ? { ...y, plan } : y)));
  /** Approved: the chat goes to agent mode and the plan (maybe edited) starts the work. */
  const approvePlan = (turn: Turn, edited?: string, run: 'agent' | 'auto' = 'agent') => {
    if (busy) return;
    const plan = (edited ?? planOf(turn)).trim();
    if (!plan) return;
    markPlan(turn, 'approved');
    setPlanEdit(null);
    setChatMode(run, run === 'auto');
    // As a queued message: what the user is typing stays in the box.
    void send(
      planApprovedPrompt(plan, lang === 'en' ? 'en' : 'es'),
      [],
      true,
      undefined,
      true,
      run,
    );
  };
  const rejectPlan = (turn: Turn) => {
    markPlan(turn, 'rejected');
    textarea.current?.focus();
  };

  const revert = async () => {
    if (!conversationId) return;
    if (!(await confirmDialog(t('revertConfirm', { n: changed.length }), { danger: true }))) return;
    let restored: string[];
    try {
      restored = await api().ai.revert(conversationId, ownFolder);
    } catch (err) {
      toast(errText(err));
      return;
    }
    for (const p of restored) await reloadFromDisk(p);
    setChanged([]);
    toast(t('reverted', { n: restored.length }));
  };

  // Fase 2 — "volver aquí" (index of the user message) and the review of one answer's diff.
  const [rewindAt, setRewindAt] = useState<number | null>(null);
  const [reviewTurn, setReviewTurn] = useState<string | null>(null);
  const RUN_TOOLS = useMemo(() => new Set(['run_command']), []);

  // What "volver aquí" would write back: loaded once per opened dialog.
  const rewindPreview = useMemo(() => {
    if (rewindAt === null || !conversationId) return undefined;
    const rids = [...new Set(turns.slice(rewindAt).flatMap((x) => (x.rid ? [x.rid] : [])))];
    return () => api().ai.rewindPreview(conversationId, rids, ownFolder);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the dialog opens
  }, [rewindAt, conversationId]);

  const openRewind = (turn: Turn) => {
    if (busy || !conversationId) return;
    const i = turns.indexOf(turn);
    if (i >= 0) setRewindAt(i);
  };

  const rewindTo = async (i: number, mode: RewindMode) => {
    const turn = turns[i];
    if (busy || !conversationId || !turn || turn.role !== 'user') return;
    if (mode !== 'chat') {
      // That exchange and every later one (the agent cuts by order, helpers included).
      const rids = [...new Set(turns.slice(i).flatMap((x) => (x.rid ? [x.rid] : [])))];
      let restored: string[];
      try {
        restored = await api().ai.rewind(conversationId, rids, ownFolder);
      } catch (err) {
        toast(errText(err));
        return;
      }
      for (const p of restored) await reloadFromDisk(p);
      setChanged((c) => c.filter((p) => !restored.includes(p)));
      toast(restored.length ? t('rewoundFiles', { n: restored.length }) : t('rewoundNoFiles'));
    }
    if (mode !== 'code') {
      const userIndex = turns.slice(0, i).filter((x) => x.role === 'user').length;
      try {
        await api().ai.rewindConversation(conversationId, userIndex);
      } catch (err) {
        toast(errText(err));
        return;
      }
      setTurns(turns.slice(0, i));
      setInput(turn.content);
      setTimeout(() => textarea.current?.focus(), 30);
    }
  };

  const noProviders = models.length === 0 && !settings.defaultModel;
  const online = useOnline();
  /** Providers that run on this machine (they keep working offline); read when offline. */
  const [localProviders, setLocalProviders] = useState<string[] | null>(null);
  useEffect(() => {
    if (online || localProviders) return;
    void api()
      .ai.providers()
      .then((list) => setLocalProviders(list.filter((p) => p.local).map((p) => p.id)))
      .catch(() => setLocalProviders([]));
  }, [online, localProviders]);
  const lastUser = lastUserIndex();

  // The messages get one stable object whose functions call the latest closures: a new
  // function per render would defeat TurnView's memo and re-render every message per token.
  const latest = useRef<TurnActions | null>(null);
  latest.current = {
    editLast: () => void editLast(),
    regenerate: () => void regenerate(),
    continueLast,
    agentOff: () => setAgentMode(false),
    quote: quoteTurn,
    handoff,
    decide,
    answer,
    approvePlan: (turn, mode) => approvePlan(turn, undefined, mode),
    editPlan: (turn) => setPlanEdit(turn),
    rejectPlan,
    rewind: openRewind,
    review: (turn) => turn.rid && setReviewTurn(turn.rid),
  };
  const turnActions = useMemo<TurnActions>(
    () => ({
      editLast: () => latest.current!.editLast(),
      regenerate: () => latest.current!.regenerate(),
      continueLast: () => latest.current!.continueLast(),
      agentOff: () => latest.current!.agentOff(),
      quote: (turn) => latest.current!.quote(turn),
      handoff: (turn) => latest.current!.handoff(turn),
      decide: (toolCallId, d, rid) => latest.current!.decide(toolCallId, d, rid),
      answer: (toolCallId, a, rid) => latest.current!.answer(toolCallId, a, rid),
      approvePlan: (turn, mode) => latest.current!.approvePlan(turn, mode),
      editPlan: (turn) => latest.current!.editPlan(turn),
      rejectPlan: (turn) => latest.current!.rejectPlan(turn),
      rewind: (turn) => latest.current!.rewind(turn),
      review: (turn) => latest.current!.review(turn),
    }),
    [],
  );

  /** The agent's live task list (its last todo_write in this chat), Fase 3. */
  const todos = useMemo(() => latestTodos(turns), [turns]);
  /** Which answers are plans, and the user's verdict on each (also after reopening). */
  const plans = useMemo(
    () =>
      // The analysis of Modo Fases is run from its own panel, not approved as a plan.
      planStates(turns).map((st, i) =>
        st && turns[i - 1]?.role === 'user' && isAnalyzePrompt(turns[i - 1]!.content) ? null : st,
      ),
    [turns],
  );

  /** There is something for "Compactar chat" to sum up. */
  const canCompact = useMemo(
    () => compactable(turns, runs.current).length >= 2,
    // `runs` (a ref) changes together with `running`: that is what makes this fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [turns, running],
  );
  const toggleCompacted = useCallback(() => setShowCompacted((v) => !v), []);

  const shownModel =
    chatModel ??
    (agentMode ? settings.roles.agent : undefined) ??
    (autoDefault && !meta?.bot ? AUTO_MODEL : settings.defaultModel);
  // Offline with a cloud model: say so above the box (not only in the empty chat).
  const offlineBanner =
    !online &&
    !settings.localOnly &&
    !(shownModel && localProviders?.includes(shownModel.split('/')[0]!));

  const fileOn = includeFile && !noFolder && Boolean(active) && !active!.startsWith('::');
  const showPills =
    Boolean(reasoning) ||
    (agentMode && computerOn) ||
    webTaskOn ||
    saverOn ||
    fileOn ||
    tasksNow.active > 0;

  return (
    <div
      id={`chat-pane-${id}`}
      role="tabpanel"
      aria-labelledby={`chat-tab-${id}`}
      className={`chat chat-session ${split && visible && focusedPane === pane ? 'focused' : ''}`}
      style={{ display: visible ? 'flex' : 'none', order: pane ?? 0 }}
      onMouseDown={() => {
        if (pane !== null && getState().chatFocus !== pane) setState({ chatFocus: pane });
      }}
      onKeyDown={(e) => {
        // F6.2.3: Alt+A takes the focus to what waits for approval, from anywhere in the chat.
        if (e.defaultPrevented) return;
        if (runAgentCommand(localCommandFor(e.nativeEvent, 'chat'), e.target as Element))
          e.preventDefault();
      }}
    >
      {(split || ownFolder) && (
        <div className="chat-pane-head" title={meta?.title}>
          {shownModel && <ProviderLogo id={shownModel.split('/')[0]!} size={13} />}
          <span className="chat-pane-model">{shownModel ?? t('noModel')}</span>
          <span className="chat-pane-title">{meta?.title}</span>
          {ownFolder && (
            <button
              className="chat-pane-folder"
              title={t('chatFolderRelease', { path: ownFolder })}
              onClick={() => updateChat(id, { folder: undefined })}
            >
              <Icon name="folder" size={11} /> {folderName(ownFolder)}
            </button>
          )}
        </div>
      )}
      {showHistory && (
        <ChatHistory
          current={conversationId}
          onOpen={(cid, project, at) => openConversation(cid, project, at)}
          onClose={() => setShowHistory(false)}
          onDeleted={(cid) => {
            // The deleted conversation may be open in any chat: empty those.
            for (const c of getState().chats)
              if (c.conversationId === cid) handles.get(c.id)?.reset();
          }}
        />
      )}
      <div
        style={{ display: showHistory ? 'none' : undefined }}
        className="chat-scroll"
        // F6.2.2: a log without a live region (it would read every token); the start, the end
        // and the errors of an answer go through the announcer (chat/chatA11y.ts).
        role="log"
        aria-label={t('chatMessages')}
        ref={scroller}
        onKeyDown={(e) => {
          // Alt+↑ / Alt+↓ / Alt+End from a message (the box handles its own keys).
          if (e.defaultPrevented) return;
          if (runTurnCommand(localCommandFor(e.nativeEvent, 'chat'), e.target as Element))
            e.preventDefault();
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = nearEnd(el);
          if (stick.current !== atBottom) setAtBottom(stick.current);
          if (hidden > 0 && el.scrollTop < 400) earlier();
        }}
      >
        {hidden > 0 && (
          <Button variant="ghost" size="sm" className="chat-earlier" onClick={earlier}>
            {t('chatShowEarlier', { n: hidden })}
          </Button>
        )}
        {turns.length > 0 ? null : opening?.failed ? (
          <PanelState
            kind="error"
            className="chat-open-state"
            message={t('chatConvLoadFailed')}
            detail={opening.failed}
            onRetry={() => void loadConversation(opening.cid)}
          />
        ) : opening ? (
          <PanelState
            kind="loading"
            className="chat-open-state"
            rows={4}
            label={t('chatConvLoading')}
          />
        ) : null}
        {turns.length === 0 && !opening && (
          <ChatEmpty
            noProviders={noProviders}
            online={online}
            bot={chatBot}
            agentMode={agentMode}
            onWebTaskExample={webTaskOn ? (text) => setInput(text) : null}
            webTaskName={webTaskOpts.name}
            webTaskAvatar={webTaskFace}
          />
        )}
        <TurnList
          visible={visible}
          turns={turns}
          hidden={hidden}
          showCompacted={showCompacted}
          onToggleCompacted={toggleCompacted}
          running={running}
          busy={Boolean(busy)}
          lastUser={lastUser}
          plans={plans}
          defaultModel={settings.defaultModel}
          agentMode={agentMode}
          actions={turnActions}
        />
      </div>
      {!atBottom && turns.length > 0 && !showHistory && (
        <IconButton
          className="chat-to-bottom"
          label={t('chatScrollBottom')}
          icon={<Icon name="arrowDown" size={15} />}
          onClick={() => {
            stick.current = true;
            setAtBottom(true);
            scroller.current?.scrollTo({
              top: scroller.current.scrollHeight,
              behavior: 'smooth',
            });
          }}
        />
      )}
      {rewindAt !== null && turns[rewindAt] && (
        <RewindDialog
          edits={turns.slice(rewindAt).reduce((n, x) => n + stepsOf(x, EDIT_TOOLS), 0)}
          commands={turns.slice(rewindAt).reduce((n, x) => n + stepsOf(x, RUN_TOOLS), 0)}
          preview={rewindPreview}
          onPick={(mode) => void rewindTo(rewindAt, mode)}
          onClose={() => setRewindAt(null)}
        />
      )}
      {planEdit && (
        <PlanEditor
          plan={planOf(planEdit)}
          onClose={() => setPlanEdit(null)}
          onRun={(p, run) => approvePlan(planEdit, p, run)}
        />
      )}
      {reviewTurn && conversationId && (
        <DiffReview
          conversationId={conversationId}
          turn={reviewTurn}
          folder={ownFolder}
          commands={turns.reduce(
            (n, x) => n + (x.rid === reviewTurn ? stepsOf(x, RUN_TOOLS) : 0),
            0,
          )}
          onClose={() => setReviewTurn(null)}
        />
      )}
      {changed.length > 0 && !busy && (
        <div className="agent-changes">
          <Icon name="edit" size={14} /> {t('agentChanged', { n: changed.length })}
          <Button size="sm" start={<Icon name="undo" size={13} />} onClick={() => void revert()}>
            {t('revert')}
          </Button>
        </div>
      )}
      {offlineBanner && (
        <div className="chat-offline-banner" role="status">
          <Icon name="warning" size={13} /> {t('chatOfflineBanner')}
        </div>
      )}
      <div
        className={`chat-input${imageDrag.over ? ' is-drop-target' : ''}`}
        data-drop-label={t('chatDropImage')}
        onDragOver={(e) => {
          imageDrag.onOver(e);
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={imageDrag.onLeave}
        onDrop={(e) => {
          imageDrag.end();
          const files = [...e.dataTransfer.files];
          if (!files.some((f) => IMAGE_MIME.includes(f.type))) return;
          e.preventDefault();
          void addImages(files);
        }}
      >
        <PendingImages
          images={images}
          onRemove={(k) => setImages((cur) => cur.filter((_, j) => j !== k))}
          onDescribe={(k, desc) =>
            setImages((cur) => cur.map((im, j) => (j === k ? { ...im, desc } : im)))
          }
        />
        <PendingAttachments attachments={attachments} />
        {tasksOpen && (
          <TasksPanel
            status={tasksStatus}
            model={chatModel}
            seed={taskSeed}
            onClose={() => {
              setTasksOpen(false);
              setTaskSeed(null);
            }}
            onOpenChat={(cid, folder) => {
              setTasksOpen(false);
              openConversation(cid, folder);
            }}
          />
        )}
        {suggest && (
          <SuggestList id={suggestId} suggest={suggest} onPick={(i) => pickSuggest(suggest, i)} />
        )}
        {(phases.plan || phases.analyzing) && <PhasesPanel s={phases} busy={Boolean(busy)} />}
        {phases.picker && (
          <PhasesPicker
            files={files}
            active={ownFolder ? null : active}
            onPick={(f) => void phases.open(f)}
            onClose={() => phases.setPicker(false)}
          />
        )}
        {webTaskOn && busy && webTaskFace !== 'none' && (
          <div className="wta-worker m-rise" role="status">
            <WebTaskAvatar
              id={webTaskFace}
              size={44}
              working
              label={webTaskOpts.name || t('webTaskPill')}
            />
            <span>{t('webTaskWorking', { name: webTaskOpts.name || t('webTaskPill') })}</span>
            <span className="wta-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </div>
        )}
        {todos && (busy || todos.some((x) => x.status !== 'completed')) && (
          <TaskList todos={todos} live={Boolean(busy)} />
        )}
        <LiveQueuePanel
          queued={queued}
          retry={retry}
          busy={Boolean(busy)}
          onCancelRetry={cancelRetry}
          onSend={sendQueued}
          onEdit={(i) => {
            updateChat(id, { queued: queued.filter((_, j) => j !== i) });
            setInput((cur) => (cur.trim() ? `${cur}\n${queued[i]}` : queued[i]!));
            textarea.current?.focus();
          }}
          onRemove={(i) => updateChat(id, { queued: queued.filter((_, j) => j !== i) })}
        />
        <VoiceBar
          snap={voice.snap}
          backend={voice.backend}
          level={voice.level}
          captions={voice.captions}
          onStop={() => voice.stop()}
        />
        <textarea
          ref={textarea}
          data-chat-input
          value={input}
          rows={3}
          placeholder={
            chatMode === 'plan'
              ? t('planPlaceholder')
              : agentMode && root
                ? t('agentPlaceholder')
                : t('askPlaceholder')
          }
          aria-label={t('chatInputLabel')}
          // The "/" and "@" list: the arrows move its active row while the focus stays here.
          aria-autocomplete="list"
          aria-controls={suggest ? suggestId : undefined}
          aria-activedescendant={suggest ? suggestOptionId(suggestId, suggest.index) : undefined}
          onChange={(e) => {
            passThrough.current.typed();
            setInput(e.target.value);
            updateSuggest(e.target.value, e.target.selectionStart);
          }}
          onFocus={() => passThrough.current.focused()}
          onBlur={() => setTimeout(() => setSuggest(null), 150)}
          onKeyDown={onInputKey}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (!files.some((f) => IMAGE_MIME.includes(f.type))) return;
            e.preventDefault();
            void addImages(files);
          }}
        />
        <div className="chat-input-bar">
          <AddMenu
            open={termMenu !== null}
            onOpenChange={(o) => setTermMenu(o ? listTerminals() : null)}
            terminals={termMenu ?? []}
            reasoning={reasoning}
            agentMode={agentMode}
            computerOn={computerOn}
            webTaskOn={webTaskOn}
            webTaskOpts={webTaskOpts}
            onWebTaskOpts={setWebTaskOpts}
            onOpenWebTaskResults={() => void api().ai.openWebTaskResults()}
            webTaskAvatar={webTaskFace}
            onWebTaskAvatar={chooseWebTaskFace}
            saverOn={saverOn}
            progressOn={progressOn}
            onToggleProgress={toggleProgress}
            includeFile={includeFile}
            tasks={tasksNow}
            showTasks={Boolean(root) || tasksNow.active > 0}
            kit={kit}
            kitItems={
              kit && (!noFolder || kitCommands.length + kitSkills.length + kit.agents.length > 0)
                ? agentKitItems({
                    kit,
                    canEdit: !noFolder && !ownFolder && Boolean(root),
                    onOpen: (path) =>
                      void openFile(path).catch((err: unknown) => toast(errText(err))),
                    onInsert: (name) => {
                      setInput(`/${name} `);
                      textarea.current?.focus();
                    },
                    onCreate: (kind) => void createKit(kind),
                  })
                : null
            }
            rules={rulesView}
            rulesItems={
              rulesView?.enabled && rulesView.active.length + rulesView.available.length > 0
                ? rulesMenuItems({
                    view: rulesView,
                    readOnly: Boolean(ownFolder),
                    onOpen: (path) => void openFile(path),
                    onMention: (name) => {
                      setInput((v) => `${v}${v && !/\s$/.test(v) ? ' ' : ''}@${name} `);
                      textarea.current?.focus();
                    },
                    onEdit: () => void runCommand('ai.rules'),
                    onInit: () => void runSlash('/init'),
                  })
                : null
            }
            onAttachFile={attachFile}
            onPhases={() => phases.setPicker(true)}
            onAttachImage={() => imagePicker.current?.click()}
            onStudio={() => void openStudio()}
            onReasoning={setReasoning}
            onToggleComputer={() => void toggleComputer()}
            onToggleWebTask={toggleWebTask}
            onToggleSaver={toggleSaver}
            onToggleIncludeFile={() => setIncludeFile(!includeFile)}
            onTasks={() => setTasksOpen(true)}
            onUntilTests={root ? untilTests : null}
            onOpenTerminal={() => setState({ panelOpen: true })}
            onTerminal={(tid, what) => {
              sendTerminalToChat(tid, what);
              textarea.current?.focus();
            }}
          />
          <ModeMenu mode={chatMode} onChange={(m) => setChatMode(m)} />
          {showPills && (
            <div className="chat-pills" role="group" aria-label={t('chatPills')}>
              {reasoning && (
                <Pill
                  icon={<Icon name="thinking" size={13} />}
                  className="reasoning-pill"
                  removeName={t('reasoningLabel')}
                  hint={t('reasoningTitle')}
                  onRemove={() => {
                    setReasoning('');
                    saveReasoning('');
                  }}
                >
                  <ReasoningSelect value={reasoning} onChange={setReasoning} />
                </Pill>
              )}
              {agentMode && computerOn && (
                <Pill
                  tone="warn"
                  icon={<Icon name="monitor" size={13} />}
                  className="computer-pill m-pop"
                  removeName={t('computerPillOn')}
                  hint={t('computerPillTitle')}
                  onRemove={() => void toggleComputer()}
                >
                  <span className="pill-label">{t('computerPillOn')}</span>
                </Pill>
              )}
              {webTaskOn && (
                <Pill
                  tone="accent"
                  icon={<Icon name="globe" size={13} />}
                  className={`webtask-pill m-pop${busy ? ' is-working' : ''}`}
                  removeName={t('webTaskPill')}
                  hint={t('webTaskTitle')}
                  onRemove={toggleWebTask}
                >
                  <span className="pill-label">
                    {[
                      webTaskOpts.name || t('webTaskPill'),
                      skillLabel(webTaskOpts.skill),
                      webTaskOpts.minutes > 0 ? minutesLabel(webTaskOpts.minutes) : undefined,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </Pill>
              )}
              {saverOn && (
                <Pill
                  tone="ok"
                  icon={<Icon name="leaf" size={13} />}
                  className="saver-pill"
                  removeName={t('saverMenu')}
                  hint={t('saverTitle')}
                  onRemove={toggleSaver}
                >
                  <span className="pill-label">{t('saverPill')}</span>
                </Pill>
              )}
              {fileOn && (
                <Pill
                  icon={<Icon name="file" size={13} />}
                  className="file-pill m-pop"
                  removeName={t('includeFile')}
                  hint={active!}
                  onRemove={() => setIncludeFile(false)}
                >
                  <span className="pill-label">{active!.split('/').pop()}</span>
                </Pill>
              )}
              {tasksNow.active > 0 && (
                <Pill
                  tone={tasksNow.waiting ? 'warn' : 'neutral'}
                  icon={<Icon name="layers" size={13} />}
                  className="tasks-pill"
                >
                  <Tooltip content={t('tasksChip', tasksNow)}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="chat-pill-open"
                      aria-label={`${t('tasksPanel')}: ${t('tasksChip', tasksNow)}`}
                      aria-haspopup="dialog"
                      pressed={tasksOpen}
                      onClick={() => setTasksOpen(true)}
                    >
                      {tasksNow.active}
                    </Button>
                  </Tooltip>
                </Pill>
              )}
            </div>
          )}
          <input
            ref={imagePicker}
            type="file"
            accept={IMAGE_MIME.join(',')}
            multiple
            hidden
            onChange={(e) => {
              void addImages([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
          {(compacting || canCompact) && (
            <IconButton
              className="bar-btn compact-btn"
              label={t('chatCompact')}
              tooltip={compacting ? t('chatCompacting') : t('chatCompact')}
              loading={compacting}
              icon={<Icon name="minimize" size={15} />}
              onClick={() => void compactChat()}
            />
          )}
          <span className="chat-input-spacer" aria-hidden="true" />
          <Tooltip content={chatModel ? t('chatModelOwn') : t('chatModelFor')}>
            <Button
              variant="ghost"
              size="sm"
              className={`model-chip ${chatModel ? 'own' : ''}`}
              aria-haspopup="dialog"
              start={
                shownModel === AUTO_MODEL ? (
                  <AutoLogo size={14} />
                ) : (
                  shownModel && <ProviderLogo id={shownModel.split('/')[0]!} size={13} />
                )
              }
              onClick={pickModel}
            >
              <span className="model-chip-label">
                {shownModel === AUTO_MODEL ? t('autoModel') : (shownModel ?? t('noModel'))}
              </span>
              <Icon name="chevronDown" size={12} />
            </Button>
          </Tooltip>
          {!voice.live && (
            <DictationButton
              state={dictation.state}
              level={dictation.level}
              elapsed={dictation.elapsed}
              onStart={() => void dictation.start()}
              onStop={() => dictation.stop()}
              onCancel={() => dictation.abort()}
            />
          )}
          {dictation.state === 'idle' && (
            <VoiceButton
              live={voice.live}
              onStart={() => void voice.start()}
              onStop={() => voice.stop()}
            />
          )}
          {beforeImprove !== null && (
            <IconButton
              className="bar-btn"
              label={t('chatImproveUndo')}
              icon={<Icon name="undo" size={15} />}
              onClick={() => {
                setInput(beforeImprove);
                setBeforeImprove(null);
                textarea.current?.focus();
              }}
            />
          )}
          {input.trim() && (
            <IconButton
              className="bar-btn improve-btn"
              label={t('chatImprove')}
              tooltip={improving ? t('chatImproving') : t('chatImprove')}
              loading={improving}
              icon={<Icon name="edit" size={15} />}
              onClick={() => void improvePrompt()}
            />
          )}
          {(!busy || input.trim()) && (
            // One send button; "send now", "queue" and "in parallel" are in its menu.
            <SendButton
              busy={Boolean(busy)}
              hasInput={Boolean(input.trim())}
              onSend={() => void submit()}
              onQueue={enqueue}
              onParallel={sendParallel}
            />
          )}
          {busy && (
            <Tooltip content={t('chatStopHint')}>
              <Button
                variant="danger"
                size="sm"
                className="stop-btn"
                start={<Icon name="stop" size={13} />}
                onClick={stop}
              >
                {t('stop')}
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The chat panel: a tab per chat (they all run at the same time), optionally two of them
 * side by side, each with its own model, mode and conversation.
 */
export function ChatPanel() {
  const chats = useStore((s) => s.chats);
  const activeChat = useStore((s) => s.activeChat);
  const split = useStore((s) => s.chatSplit);
  const focus = useStore((s) => s.chatFocus);
  const historyFor = useStore((s) => s.chatHistoryFor);
  const list = useStore((s) => s.chatList);
  const focusedId = focus === 1 && split ? split : activeChat;
  const phoneOn = useStore((s) => s.phone.running);
  const appSettings = useStore((s) => s.settings);
  useEffect(() => {
    if (phoneOn) pushToPhone();
  }, [phoneOn, chats, focusedId, appSettings]);

  // The header buttons do not fit next to the tabs in a narrow panel: all but "new chat" and
  // close go to a "more" menu.
  const root = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth > 0 && el.clientWidth < 360));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const tabs: TabItem[] = chats.map((c, i) => {
    const label = c.title || t('chatTabN', { n: i + 1 });
    const partner = Boolean(split) && c.id !== focusedId && (c.id === activeChat || c.id === split);
    return {
      value: c.id,
      id: `chat-tab-${c.id}`,
      controls: `chat-pane-${c.id}`,
      label,
      icon: <ChatStatus c={c} />,
      status: [chatStatusText(c), partner && t('chatSplitShown')].filter(Boolean).join(', '),
      badge: partner ? <Icon name="columns" size={10} /> : undefined,
      title: [label, c.folder && folderName(c.folder)].filter(Boolean).join(' · '),
      closable: chats.length > 1,
    };
  });
  /** Middle click on a tab closes its chat, as before. */
  const tabChat = (target: EventTarget) => {
    const id = (target as Element).closest?.('[role="tab"]')?.id ?? '';
    return id.startsWith('chat-tab-') ? id.slice('chat-tab-'.length) : null;
  };
  // Switching chats (F5.3.2): only the session that comes on screen is animated; all stay mounted.
  const panesBefore = useRef<ChatPanes | null>(null);
  useLayoutEffect(() => {
    const now: ChatPanes = { active: activeChat, split, ids: chats.map((c) => c.id) };
    const before = panesBefore.current;
    panesBefore.current = now;
    if (before) playChatEnters(chatEnters(before, now));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a switch animates, not a new tab
  }, [activeChat, split]);
  const historyOn = historyFor === focusedId;
  const toggleHistory = () => setState({ chatHistoryFor: historyOn ? null : focusedId });

  return (
    <div className="chat chat-multi" ref={root}>
      <div className="panel-header chat-tabs-bar">
        <div
          className="chat-tabs-wrap"
          onMouseDown={(e) => {
            const id = e.button === 1 ? tabChat(e.target) : null;
            if (!id) return;
            e.preventDefault();
            void requestCloseChat(id);
          }}
        >
          <Tabs
            className="chat-tabs"
            label={t('chatListTitle')}
            items={tabs}
            value={focusedId ?? ''}
            onValueChange={(id) => selectChat(id)}
            onClose={(id) => void requestCloseChat(id)}
            overflow="menu"
            activationMode="manual"
            closeLabel={t('close')}
            moreLabel={t('chatTabsMore')}
          />
        </div>
        <span className="chat-head-actions">
          {!narrow && (
            <IconButton
              size="sm"
              aria-label={t('chatListToggle')}
              icon={<Icon name="menu" size={15} />}
              pressed={list}
              onClick={toggleChatList}
            />
          )}
          <IconButton
            size="sm"
            aria-label={t('chatNewTab')}
            shortcut={shortcutOf('chat.new')}
            icon={<Icon name="plus" size={15} />}
            onClick={() => newChat()}
          />
          {narrow ? (
            <Menu
              align="end"
              label={t('chatHeadMore')}
              trigger={
                <IconButton
                  size="sm"
                  aria-label={t('chatHeadMore')}
                  // ⋮, not ⋯: the tabs' own "more chats" button sits right beside it.
                  icon={<span aria-hidden="true">⋮</span>}
                />
              }
              items={[
                {
                  label: t('chatNewQuestionShort'),
                  title: t('chatNewQuestion'),
                  icon: <Icon name="message" size={14} />,
                  onSelect: () => newQuestionChat(),
                },
                {
                  label: t('chatNewInFolder'),
                  icon: <Icon name="folderPlus" size={14} />,
                  onSelect: () => void newChatInFolder(),
                },
                { type: 'separator' },
                {
                  type: 'checkbox',
                  label: t('chatSplit'),
                  shortcut: shortcutOf('chat.split'),
                  icon: <Icon name="columns" size={14} />,
                  checked: Boolean(split),
                  onCheckedChange: () => toggleChatSplit(),
                },
                {
                  type: 'checkbox',
                  label: t('histTitle'),
                  icon: <Icon name="history" size={14} />,
                  checked: historyOn,
                  onCheckedChange: toggleHistory,
                },
                {
                  type: 'checkbox',
                  label: t('chatListToggle'),
                  icon: <Icon name="menu" size={14} />,
                  checked: list,
                  onCheckedChange: () => toggleChatList(),
                },
              ]}
            />
          ) : (
            <>
              <IconButton
                size="sm"
                aria-label={t('chatNewQuestion')}
                icon={<Icon name="message" size={15} />}
                onClick={() => newQuestionChat()}
              />
              <IconButton
                size="sm"
                aria-label={t('chatNewInFolder')}
                icon={<Icon name="folderPlus" size={15} />}
                onClick={() => void newChatInFolder()}
              />
              <IconButton
                size="sm"
                aria-label={t('chatSplit')}
                tooltip={split ? t('chatUnsplit') : t('chatSplit')}
                shortcut={split ? undefined : shortcutOf('chat.split')}
                icon={<Icon name="columns" size={15} />}
                pressed={Boolean(split)}
                onClick={toggleChatSplit}
              />
              <IconButton
                size="sm"
                aria-label={t('histTitle')}
                icon={<Icon name="history" size={15} />}
                pressed={historyOn}
                onClick={toggleHistory}
              />
            </>
          )}
          <IconButton
            size="sm"
            aria-label={t('close')}
            icon={<Icon name="close" size={15} />}
            onClick={() => setState({ chatOpen: false })}
          />
        </span>
      </div>
      <div className="chat-body">
        {list && <ChatList focusedId={focusedId} />}
        <div className={`chat-panes ${split ? 'split' : ''}`}>
          {chats.map((c) => {
            const pane = c.id === activeChat ? 0 : c.id === split ? 1 : null;
            // One barrier per chat: a broken chat does not take the others down.
            return (
              <ErrorBoundary
                key={c.id}
                scope={`chat:${c.id}`}
                className="chat-session"
                style={{ order: pane ?? 0 }}
                hidden={pane === null}
              >
                <ChatSession id={c.id} pane={pane} split={Boolean(split)} />
              </ErrorBoundary>
            );
          })}
        </div>
      </div>
    </div>
  );
}
