import type { CadEnginesView, CadFormat, CadRenderView } from './cad.js';
import type { WebTaskOptions } from './webTask.js';
import type {
  SketchupRunView,
  SketchupStatusView,
  SketchupUnits,
  SkpInfoView,
} from './sketchup.js';
import type { McpPromptView, McpResourceView } from './mcpContext.js';
import type { McpAskAnswer, McpAskView, McpSamplingStatus } from './mcpAsk.js';
import type { McpAppData, McpAppView, McpToolPermission, McpToolSearchMode } from './mcpApps.js';
import type { BgModelId, BgStatusView } from './bgRemove.js';
import type { UpscaleFactor, UpscaleStatus } from './upscale.js';
import type {
  PrinterAction,
  PrinterConfig,
  PrinterKind,
  PrinterStatus,
  SliceSettings,
  SliceView,
  SlicerView,
} from './slicer.js';
import type { DesignApplyResult, DesignOp, DesignSessionView } from './design.js';
import type { StoreInput, StoreStatus } from './pluginStore.js';
import type { PluginReview, ScanRisk } from './pluginScan.js';
import type { AutoTaskInput, AutomationsStatus, BotInput } from './automations.js';
import type { BoardCard, BoardFilter, BoardView } from './agentsBoard.js';
import type { CollectionEntry, ContextCollection } from './collections.js';
import type { MemoryCategory, SensitiveSettings } from './memoryCategories.js';
import type {
  HistoryFacets,
  HistorySearchRequest,
  HistorySearchResult,
} from './chatHistorySearch.js';
/**
 * The only surface the sandboxed renderer can call. Implemented in preload over a
 * whitelisted set of IPC channels; every argument is re-validated with Zod in main.
 * API keys flow renderer -> main exactly once (when the user types them) and never back.
 */
import type { ChatMessage, ModelInfo } from '@omni/shared';
import type { IssueRequest, IssuerStatus, LicenseStatus } from './plans.js';
import type { AccountCredentials, AccountStatus } from './account.js';
import type { ChromeState } from './windowChrome.js';
import type { IntegrationId, IntegrationStatus } from './integrations.js';
import type { AboutText } from './buildInfo.js';
import type { TestDiscovery, TestEvent, TestRunRequest, TestRunSummary } from './testing.js';
import type {
  JupyterStatus,
  KernelInfo,
  NbCompletions,
  NbVariable,
  JsonObject,
  NotebookEvent,
} from './notebook.js';
import type { WidgetSnapshot } from './nbWidgets.js';
import type {
  DockerAction,
  DockerContainer,
  DockerDetails,
  DockerDiskRow,
  DockerEvent,
  DockerJob,
  DockerPrune,
  DockerStats,
  DockerImage,
  DockerNetwork,
  DockerRunSpec,
  DockerStatus,
  DockerVolume,
} from './docker.js';
import type {
  PioBoard,
  PioDevice,
  PioEvent,
  PioInstalledLibs,
  PioJob,
  PioLibrary,
  PioProject,
  PioResult,
  PioStatus,
} from './platformio.js';
import type { GamesScan, GameTemplate, GodotProblem, GodotStatus } from './games.js';
import type { EngineBuildOptions, EngineBuildResult, EngineStatus } from './engineBuild.js';

/** Fase 6: what the Games panel hears while a game runs. */
export type GamesEvent =
  | { kind: 'run-data'; key: string; chunk: string }
  | { kind: 'run-end'; key: string; code: number | null };
import type {
  MobileAction,
  MobileDevice,
  MobileEvent,
  MobileInput,
  MobileProject,
  MobileTools,
} from './mobile.js';
import type {
  Breakpoint,
  DebugConfig,
  DebugConfigList,
  DebugEvent,
  DebugVariable,
  ExtensionSearchItem,
  InstalledExtension,
} from './devtools.js';
import type { EditorSourceView, ImportChoice, ImportPlan, ImportResult } from './importEditors.js';
import type { LspStatus, NextEditRequestView, NextEditResultView } from './lsp.js';
import type { SuggestionStatsRow } from './nextEdit.js';
import type { ExportOptions, MediaItem, Transcript, VideoProject } from './video.js';
import type { DictationEngine, DictationEngineId, DictationResult } from './dictation.js';
import type {
  VoiceBackendId,
  VoiceBackendInfo,
  VoiceBackendPref,
  VoiceServerEvent,
} from './voiceSession.js';
import type { VideoAgentResult } from './videoAgent.js';
import type { TransitionDef } from './videoTransitions.js';

/** Fase 4A: a screen or window that can be recorded. */
export interface CaptureSourceView {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  /** PNG data URL (small). */
  thumb: string;
  icon?: string;
}

/** Fase 13: a speech-to-text engine as the video editor lists it. */
export type SttEngineId = 'local' | 'openai' | 'groq';
export interface SttEngineView {
  id: SttEngineId;
  label: string;
  ready: boolean;
  note: string;
  cloud: boolean;
}
export type { LicenseStatus } from './plans.js';
import type {
  TaskBestOfView,
  TaskCreateView,
  TaskView,
  TasksStatusView,
  TasksUsageView,
} from './tasks.js';
import type { JudgeOptionsView, JudgeReportView } from './judge.js';
import type { AcpAgentView, AcpSessionView } from './acp.js';
export type { JudgeOptionsView, JudgeReportView } from './judge.js';
export type {
  TaskBestOfView,
  TaskCreateView,
  TaskView,
  TasksStatusView,
  TasksUsageView,
} from './tasks.js';
import type {
  PlaygroundEvent,
  PlaygroundParams,
  PlaygroundResult,
  PlaygroundRunRequest,
  PromptTemplate,
} from './playground.js';
import type { CodeLang } from './playgroundCode.js';
import type { GenEstimate, GenEvent, GenModelView, GenRequest, GenResult } from './mediaGen.js';
import type { AudioSummaryResult, AudioSummarySource, AudioVoiceChoice } from './audioSummary.js';
import type { AvatarRequest, AvatarStatus } from './videoAvatar.js';
import type { Render3DFormat, Scene3D } from './scene3d.js';
import type { BlenderEngine } from './scene3dBpy.js';
import type { Gen3DEvent, Gen3DModel, Gen3DRequest } from './gen3d.js';
import type { BuildDeployView, BuildView } from './build.js';
import type { ProjectMap, ProjectMapOptions } from './projectMap.js';
import type { WikiOptions, WikiStatus, WikiUpdateResult } from './wiki.js';

export interface WorkspaceInfo {
  /** The first folder: its files have plain relative paths. */
  root: string;
  name: string;
  branch: string | null;
  /**
   * 0B.5 multi-root: every folder of the window, the first one first. The added ones are
   * reached as "@name/…" paths (their `prefix`). Missing = one folder.
   */
  folders?: WorkspaceFolder[];
  /** The .code-workspace file the folders were opened from (or saved to). */
  workspaceFile?: string;
}

/** One folder of a multi-root window. */
export interface WorkspaceFolder {
  name: string;
  /** Absolute path on disk. */
  path: string;
  /** "" for the first folder, "@name" for an added one (the start of its paths). */
  prefix: string;
}

export interface DirEntry {
  name: string;
  /** Path relative to the workspace root, '/' separated. */
  path: string;
  dir: boolean;
}

export interface FileContent {
  content: string;
  binary: boolean;
  tooLarge: boolean;
}

/** Raw slice of a file: `bytes` starts at the requested offset; `size` is the whole file. */
export interface FileBytes {
  bytes: Uint8Array<ArrayBuffer>;
  size: number;
}

export interface SearchHit {
  path: string;
  line: number;
  column: number;
  text: string;
}

export interface ProviderView {
  id: string;
  name: string;
  category: string;
  status: string;
  adapter: string;
  connected: boolean;
  store: string | null;
  needsKey: boolean;
  keyUrl: string | null;
  docsUrl: string | null;
  notes: string | null;
  params: { name: string; label: string; value: string; placeholder?: string }[];
  implemented: boolean;
  /** Catalog models (shown even before the provider is connected). */
  models: CatalogModelView[];
  local: boolean;
  /** Added by the user (API endpoint or CLI not in the catalog); can be deleted. */
  custom: boolean;
}

/** A provider the user adds by hand: an API endpoint or a terminal agent (CLI). */
export type CustomProviderSpec =
  | {
      kind: 'api';
      name: string;
      adapter: 'openai-compatible' | 'openai-responses' | 'anthropic' | 'google-gemini';
      baseUrl: string;
      /** Header that carries the key (e.g. x-api-key); empty = Authorization: Bearer. */
      authHeader?: string;
      noAuth?: boolean;
      local?: boolean;
      /** Model ids to offer when the endpoint cannot list them. */
      models?: string[];
    }
  | {
      kind: 'cli';
      name: string;
      /** Program name in the PATH (or file name; the full path goes in the "command" param). */
      command: string;
      /** Output format of a known CLI, or "generic" (prompt on stdin, plain-text answer). */
      profile: string;
      args?: string[];
      models?: string[];
    };

export interface CatalogModelView {
  id: string;
  label?: string;
  context?: number | null;
  inputPrice?: number | null;
  outputPrice?: number | null;
  tools?: boolean | null;
  vision?: boolean | null;
  reasoning?: boolean | null;
}

export type AiRole = 'chat' | 'agent' | 'inline';

/** A file one agent exchange changed (Fase 2, diff review). */
export interface TurnDiffFileView {
  path: string;
  /** null = the exchange created it. */
  before: string | null;
  /** null = the exchange deleted it. What that exchange left, not later ones. */
  after: string | null;
  /** The file changed after it (a later message or by hand). */
  changedSince: boolean;
}

/** One file "Volver aquí" would write back (Fase 2). */
export interface RewindFileView {
  path: string;
  /** delete = the agent created it. */
  action: 'restore' | 'delete';
  /** Changed after the agent's last write: that work is lost too. */
  edited: boolean;
}

export interface ConversationView {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  model: string | null;
  project: string | null;
  messageCount: number;
}

export interface SavedMessageView {
  role: 'user' | 'assistant';
  content: string;
  model: string | null;
  ts: number;
  /** Rendering data saved with the turn (tool cards, cost, errors, attached context). */
  display: unknown;
}

export interface UsageRowView {
  provider: string;
  name: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  unpricedRequests: number;
}

export interface UsageReport {
  today: UsageRowView[];
  month: UsageRowView[];
  /** Last 30 days, local dates. */
  days: { day: string; provider: string; costUsd: number; requests: number; tokens: number }[];
  budgets: Record<string, { daily?: number; monthly?: number; hardStop: boolean }>;
}

/** What Varen can be the default app for (Settings → App predeterminada). */
export type DefaultAppPart =
  | 'files'
  | 'images'
  | 'models'
  | 'media'
  | 'browser'
  | 'mail'
  /** "Abrir con Varen Studio" in the menu of the file explorer (Windows). */
  | 'menu';

/** Settings → App predeterminada: what the system knows about Varen as default app. */
export interface DefaultAppsStatus {
  platform: string;
  /** Varen is offered for each part ("Abrir con"; on Linux: the default for its types). */
  parts: Record<DefaultAppPart, boolean>;
  /** The system's default browser is Varen now. */
  defaultBrowser: boolean;
  /** E-mail links (mailto:) open in Varen now. */
  defaultMail: boolean;
  /** Registered by another copy of Varen (moved or another build): register again. */
  stale: boolean;
}

/** What a backup holds (Settings → Respaldo). */
export interface BackupSummary {
  createdAt: string;
  app: string;
  files: number;
  /** Keys and tokens. */
  secrets: number;
  bytes: number;
}

/**
 * What the app knows about itself (`app:about`): the "About" section, the native dialog and
 * the diagnostic report all read it. The fields of `AboutText` (name, version, channel,
 * edition, commitShort, dirty, builtAt, electron, chromium, node, v8, os, arch) plus these.
 */
export interface AboutInfo extends AboutText {
  /** Full commit hash, or `'unknown'`. */
  commit: string;
  /** Language of the system, as Electron reports it ("es-MX"). */
  locale: string;
  /** Installed app (true) or run from the sources (false). */
  packaged: boolean;
}

/** What `dev:reset` can put back to its defaults (F7.4.7). */
export const DEV_RESET_KINDS = ['cache', 'layout', 'prefs'] as const;
export type DevResetKind = (typeof DEV_RESET_KINDS)[number];

/**
 * Failures of the main process `dev:simulate` can cause on purpose (F7.4.8): an uncaught
 * exception, an unhandled rejection, a call that answers after 5 s and a call that fails.
 */
export const DEV_SIMULATE_KINDS = [
  'main-error',
  'main-rejection',
  'slow-ipc',
  'ipc-error',
] as const;
export type DevSimulateKind = (typeof DEV_SIMULATE_KINDS)[number];

/** Sections of the developer diagnostic bundle (F7.4.9). */
export const DEV_BUNDLE_SECTIONS = [
  'about',
  'prefs',
  'flags',
  'layout',
  'perf',
  'requests',
  'errors',
  'log',
  'system',
] as const;
export type DevBundleSection = (typeof DEV_BUNDLE_SECTIONS)[number];

/** What `dev:exportBundle` writes; `layout` and `perf` live in the renderer, which sends them. */
export interface DevBundleOptions {
  sections: DevBundleSection[];
  /** Include `prefs.keybindings`. */
  keybindings: boolean;
  /** Only build it: return its text and size, write nothing. */
  preview?: boolean;
  layout?: unknown;
  perf?: unknown;
}

export interface DevBundleResult {
  /** Where it was saved; null when cancelled or previewed. */
  path: string | null;
  bytes: number;
  /** The JSON text, when previewed. */
  text?: string;
}

/** Memory and CPU of one process of the app (`app.getAppMetrics()`, summed up). */
export interface DevProcessMetricView {
  pid: number;
  /** Browser (main), Tab (renderer), GPU, Utility… */
  type: string;
  name?: string;
  memoryKb: number;
  cpuPercent: number;
}

/** `dev:metrics` (F7.4.4). */
export interface DevMetricsView {
  processes: DevProcessMetricView[];
  /** process.memoryUsage() of the main process, in bytes. */
  main: {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
    arrayBuffers: number;
  };
}

/**
 * One request to an AI provider (`dev:requests`, F7.4.5). Exactly these 17 fields: never
 * headers, bodies, messages, keys or full URLs.
 */
export interface DevRequestView {
  id: string;
  startedAt: number;
  provider: string;
  model: string;
  role: 'chat' | 'agent' | 'edit';
  /** Host name only: no path, no query. */
  host: string;
  /** HTTP status, or 'error' when there was no response. */
  status: number | 'error';
  /** Redacted error class, at most 200 characters. */
  errorKind: string | null;
  durationMs: number;
  firstTokenMs: number | null;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  streamed: boolean;
  toolCalls: number;
  retries: number;
}

/** Color themes: the two base ones plus extra palettes (see renderer/themes.ts). */
export const THEME_IDS = [
  'dark',
  'light',
  'midnight',
  'dracula',
  'monokai',
  'nord',
  'solarized-light',
  'github-light',
  'hc-dark',
  'hc-light',
] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** The app's current colors (CSS colors, e.g. "#1b1b1f"), so Varen 3D Pro looks the same. */
export interface Pro3DLook {
  dark: boolean;
  bg: string;
  fg: string;
  accent: string;
}

export interface Settings {
  defaultModel: string | null;
  /** Per-role overrides; missing roles use defaultModel. */
  roles: Partial<Record<AiRole, string>>;
  localOnly: boolean;
  theme: ThemeId;
  todayUsd: number;
  /** App version (package.json). */
  version: string;
  /** Show the guided setup / what's new on start (off for automated tests). */
  intro: boolean;
}

/** Editor and app preferences (Settings screen), kept in desktop.json. */
export interface Prefs {
  /** Size of the whole interface, in percent (100 = real size). */
  uiZoom: number;
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: boolean;
  formatOnSave: boolean;
  autoSave: boolean;
  /** Ghost-text suggestions while typing (costs tokens; off by default). */
  inlineCompletions: boolean;
  /** Send .zinarix/rules.md (or AGENTS.md) to the chat and the agent. */
  projectRules: boolean;
  /** While the AI works, a cheap model writes in the chat what it is doing, in plain words. */
  progressNotes: boolean;
  /** Command id -> shortcut ("Ctrl+Shift+G"); overrides the defaults. */
  keybindings: Record<string, string>;
  /** Language servers (Python, Go, Rust…) for go-to-definition, rename and errors. */
  lsp: boolean;
  /** Monaco language id -> command line of its language server (overrides the built-in one). */
  lspCommands: Record<string, string>;
  /** Predict the next edit (Tab jumps there); works together with inlineCompletions. */
  nextEdit: boolean;
  /** Fase 8: add the missing imports when a suggestion is accepted. */
  autoImport: boolean;
  /** "Auto" is the default model: chats without their own model let Auto pick each turn. */
  autoDefault: boolean;
  /** The round "Ayuda de Varen" button (help assistant) in the corner. */
  helperBubble: boolean;
  /** Local Ollama model of the help assistant ("qwen2.5:1.5b"). */
  helperModel: string;
  /** Fase 18: Mica (Windows 11) or vibrancy (macOS) behind the title bar and the side bar. */
  windowEffects: boolean;
  /** Fase 5A: background tasks that run at the same time (1–8; the rest wait in the queue). */
  taskParallel: number;
  /** Fase 1.4: "Revisar antes de terminar" in agent and auto modes (full access always reviews). */
  criticAgent: boolean;
  /** Fase 1.4: the reviewer's model ("provider/model"); empty = picked on its own. */
  criticModel: string;
  /** Fase 1.6b: in auto mode a small local model judges the commands the rules leave undecided. */
  riskJudge: boolean;
  /** Fase 1.6b: that local model ("provider/model"); empty = the smallest local one. */
  riskJudgeModel: string;
  /** 3.2a: engine of "Hablar con el agente" (auto = OpenAI Realtime, Gemini Live, local). */
  voiceBackend: VoiceBackendPref;
  /** 3.2a: OpenAI Realtime model; empty = gpt-realtime. */
  voiceOpenaiModel: string;
  /** 3.2a: Gemini Live model; empty = the default. */
  voiceGeminiModel: string;
  /** 3.3: model that writes "Escuchar el resumen" ("provider/model"); empty = local or cheapest. */
  audioSummaryModel: string;
  /** 4.1c: model that answers MCP sampling ("provider/model"); empty = the server's hint, local or cheapest. */
  mcpSamplingModel: string;
  /** 4.1c: US$ each MCP server may spend per day on sampling (local models are free). */
  mcpSamplingBudget: number;
  /** 4.1c: most tokens one MCP sampling answer may have. */
  mcpSamplingMaxTokens: number;
  /** 4.1d: MCP tools searched with find_mcp_tools instead of all listed (auto: when many). */
  mcpToolSearch: McpToolSearchMode;
  /** 4.2a: other agents use Varen's tools through `omni mcp` (off by default). */
  mcpServer: boolean;
  /** 4.2b: also over local HTTP with a token (http://127.0.0.1:<mcpHttpPort>/mcp; off by default). */
  mcpServerHttp: boolean;
  /** 4.2b: port of the local MCP HTTP server. */
  mcpHttpPort: number;
  /** 4.2b: the user's changes to the white list of tools other agents get. */
  mcpServeTools: { on: string[]; off: string[] };
  /**
   * 4.4a: ACP agents the user adds, or a known one with another command
   * (id, name, command, args, env).
   */
  acpAgents: {
    id: string;
    name?: string;
    command: string;
    args?: string[];
    env?: Record<string, string>;
  }[];
  // Rediseño F1.5.1: accessibility and interface preferences (docs/rediseno, table 0.7).
  /** Less movement: follow the system, always or never. */
  reduceMotion: 'system' | 'on' | 'off';
  /** Size of the interface text, in percent (80–200 in steps of 10). */
  fontScale: number;
  /** Colours of states (ok, danger, diff) for a kind of colour blindness. */
  colorVision: 'none' | 'protan' | 'deutan' | 'tritan';
  /** Use the high-contrast theme while the system asks for high contrast. */
  followSystemContrast: boolean;
  focusRing: 'normal' | 'thick';
  /** Bigger click targets (32 px instead of 24 px). */
  largeTargets: boolean;
  /** One-key shortcuts in the studios (video, paint, vector, 3D). */
  singleKeyShortcuts: boolean;
  /** How much the app tells screen readers. */
  announce: 'off' | 'brief' | 'full';
  /** Video Studio: captions on by default when exporting. */
  captionsDefault: boolean;
  showVersionInStatusBar: boolean;
  /** Developer mode. */
  devMode: boolean;
  /** Experimental features: flag name -> on. */
  flags: Record<string, boolean>;
}

/** Steps of the interface size (Ver > Acercar / Alejar and Settings). */
export const UI_ZOOM_STEPS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

export const DEFAULT_PREFS: Prefs = {
  uiZoom: 100,
  fontSize: 14,
  fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Menlo, Consolas, monospace",
  tabSize: 2,
  wordWrap: false,
  minimap: true,
  lineNumbers: true,
  formatOnSave: false,
  autoSave: false,
  inlineCompletions: false,
  projectRules: true,
  progressNotes: true,
  keybindings: {},
  lsp: true,
  lspCommands: {},
  nextEdit: true,
  autoImport: true,
  autoDefault: false,
  helperBubble: true,
  helperModel: 'qwen2.5:1.5b',
  windowEffects: true,
  taskParallel: 3,
  criticAgent: false,
  criticModel: '',
  riskJudge: false,
  riskJudgeModel: '',
  voiceBackend: 'auto',
  voiceOpenaiModel: '',
  voiceGeminiModel: '',
  audioSummaryModel: '',
  mcpSamplingModel: '',
  mcpSamplingBudget: 0.25,
  mcpSamplingMaxTokens: 2000,
  mcpToolSearch: 'auto',
  mcpServer: false,
  mcpServerHttp: false,
  mcpHttpPort: 47821,
  mcpServeTools: { on: [], off: [] },
  acpAgents: [],
  reduceMotion: 'system',
  fontScale: 100,
  colorVision: 'none',
  followSystemContrast: true,
  focusRing: 'normal',
  largeTargets: false,
  singleKeyShortcuts: true,
  announce: 'brief',
  captionsDefault: false,
  showVersionInStatusBar: false,
  devMode: false,
  flags: {},
};

export interface GitFileView {
  path: string;
  /** Original path of a rename. */
  from?: string;
  /** Porcelain status letters: index (staged) and working tree. */
  index: string;
  work: string;
  untracked: boolean;
  conflict: boolean;
}
export interface GitStatusView {
  isRepo: boolean;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFileView[];
  hasCommits: boolean;
  remotes: string[];
  /** https page of the "origin" remote (GitHub, GitLab…), when it can be derived. */
  webUrl: string | null;
}
export interface GitCommitView {
  hash: string;
  short: string;
  author: string;
  date: string;
  subject: string;
  refs: string;
}
export interface GitBranchView {
  name: string;
  current: boolean;
  remote: boolean;
  upstream?: string;
}
export interface GitStashView {
  /** "stash@{0}" */
  ref: string;
  message: string;
  date: string;
}
export interface GitHubPrView {
  number: number;
  title: string;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  /** "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | "" */
  review: string;
  /** Combined CI checks of the PR head. */
  checks: 'pass' | 'fail' | 'pending' | 'none';
}
/** Fase 6: what "Revisar cambios" reviews. */
export type ReviewSourceView =
  { kind: 'local' } | { kind: 'branch'; base: string } | { kind: 'pr'; number: number };
export interface ReviewRequestView {
  source: ReviewSourceView;
  /** Reviewer models ("provider/model"); empty = the default model. */
  models: string[];
  /** Verifier model (default: the first reviewer). */
  verifier?: string;
  /** false skips the verification pass. */
  verify?: boolean;
  /** false skips the security center scanners. */
  security?: boolean;
}
export type ReviewSeverityView = 'critical' | 'high' | 'medium' | 'low';
export interface ReviewFindingView {
  id: string;
  file: string;
  line: number;
  endLine?: number;
  severity: ReviewSeverityView;
  category: 'bug' | 'security' | 'performance' | 'reliability' | 'maintainability';
  title: string;
  detail: string;
  fix?: string;
  models: string[];
  source: 'ai' | 'scanner';
  verdict: 'confirmed' | 'plausible';
  verifyNote?: string;
  /** Stable id of the finding (ignore list, already posted on the PR). */
  fingerprint?: string;
}
export interface ReviewFileView {
  path: string;
  status: 'added' | 'deleted' | 'modified' | 'renamed';
  added: number;
  removed: number;
}
export interface ReviewView {
  id: string;
  source: ReviewSourceView;
  title: string;
  prUrl?: string;
  findings: ReviewFindingView[];
  stats: {
    files: number;
    reviewedFiles: number;
    skippedFiles: string[];
    raw: number;
    offDiff: number;
    merged: number;
    falsePositives: number;
    /** Hidden by .zinarix/review-ignore.json. */
    ignored?: number;
  };
  errors: { model: string; error: string }[];
  models: string[];
  verifier?: string;
  usd: number;
  files: ReviewFileView[];
  /** Only reviews of a pull request can be published. */
  canPublish: boolean;
  /** URL of the GitHub review once published. */
  published?: string;
  at: number;
  /** Guidance the reviewers got: ".zinarix/review.md" and/or "rules" (AGENTS.md…). */
  guidance?: string[];
}
/** A saved review in the history list. */
export interface ReviewHistoryView {
  id: string;
  title: string;
  at: number;
  findings: number;
  published?: string;
}
/** What publishing the chosen findings would do. */
export interface ReviewPublishPreview {
  inline: number;
  body: number;
  /** Already on the PR (an earlier review): left out. */
  already: number;
  /** The PR got new commits after the review (comments may land on outdated lines). */
  stale: boolean;
  url: string;
}
export interface ReviewPrView {
  number: number;
  title: string;
  url: string;
  branch: string;
  author: string;
  draft: boolean;
}
export type ReviewProgressView =
  | { phase: 'review'; done: number; total: number }
  | { phase: 'verify'; done: number; total: number }
  | { phase: 'done' };

export interface GitHubStatus {
  installed: boolean;
  loggedIn: boolean;
  user: string | null;
}
export interface GitHubRepoView {
  name: string;
  description: string;
  private: boolean;
  updatedAt: string;
  url: string;
}

export interface GCloudStatus {
  /** An OAuth client is set up for "Sign in with Google" (shared with the Mail panel). */
  ready: boolean;
  connected: boolean;
  /** Address of the active Google account. */
  user: string | null;
  /** The login is kept but Google could not be reached (why); the panel retries. */
  offline?: string;
  accounts: { id: string; label: string }[];
  active: string | null;
}
export interface GCloudProject {
  id: string;
  name: string;
  number: string;
}
export interface GCloudService {
  /** e.g. bigquery.googleapis.com */
  name: string;
  title: string;
  enabled: boolean;
}
export interface GCloudDataset {
  id: string;
  location: string;
}
export interface GCloudTable {
  id: string;
  /** TABLE, VIEW, EXTERNAL… */
  type: string;
}
export interface GCloudQueryResult {
  columns: string[];
  rows: (string | null)[][];
  total: number;
  ms: number;
  /** Bytes BigQuery processed (what it bills). */
  bytes: number;
}
export interface GCloudBucket {
  name: string;
  location: string;
  storageClass: string;
  created: number | null;
}
export interface GCloudObject {
  /** Full object name (folders end in "/"). */
  name: string;
  folder: boolean;
  size: number;
  updated: number | null;
  type: string;
}
export interface GCloudSqlInstance {
  name: string;
  version: string;
  region: string;
  state: string;
  tier: string;
  ip: string;
}
export interface GCloudLogEntry {
  time: number | null;
  severity: string;
  text: string;
  resource: string;
}
/** Google Cloud services the panel lists in a generic way (one tab each). */
export const GCLOUD_KINDS = [
  'compute',
  'run',
  'functions',
  'gke',
  'pubsub',
  'secrets',
  'firestore',
  'iam',
] as const;
export type GCloudResourceKind = (typeof GCLOUD_KINDS)[number];
/** One thing of a Google Cloud service: a VM, a Cloud Run service, a topic, a member… */
export interface GCloudResource {
  id: string;
  name: string;
  /** Raw state from Google ("RUNNING", "READY"…), empty when the service has none. */
  status: string;
  /** true healthy, false failed, null stopped or unknown. */
  ok: boolean | null;
  detail: string;
  /** Public address (Cloud Run, Functions, a VM's external IP). */
  url?: string;
  /** Page of the resource in the Google Cloud console. */
  console: string;
  /** Compute Engine zone (to start or stop the VM). */
  zone?: string;
}

export interface VercelStatus {
  connected: boolean;
  /** Where the token came from: pasted in the app, or the Vercel CLI login on this machine. */
  source: 'app' | 'cli' | null;
  user: string | null;
  teams: { id: string; name: string; slug: string }[];
  /** Vercel CLI on PATH (deploys run in the terminal). */
  cli: boolean;
  /** The token is kept but the service could not be reached (why); the panel retries. */
  offline?: string;
  /** Accounts connected in the app (several at once); the panel and the AI use the active one. */
  accounts: { id: string; label: string }[];
  active: string | null;
}
export interface VercelProjectView {
  id: string;
  name: string;
  framework: string | null;
  /** Team id, or null for the personal account. */
  teamId: string | null;
  repo: string | null;
  updatedAt: number;
}
export interface VercelDeploymentView {
  id: string;
  url: string;
  state: 'QUEUED' | 'INITIALIZING' | 'BUILDING' | 'READY' | 'ERROR' | 'CANCELED' | string;
  target: 'production' | 'preview' | string;
  created: number;
  branch: string | null;
  commit: string | null;
  sha: string | null;
  creator: string | null;
  inspectorUrl: string | null;
}
export interface VercelEnvView {
  id: string;
  key: string;
  /** Git branch the variable is limited to (preview only). */
  branch: string | null;
  targets: string[];
  type: string;
}
export interface VercelProjectInfo {
  domains: { name: string; verified: boolean; redirect: string | null; branch: string | null }[];
  envs: VercelEnvView[];
}

export interface VercelSettings {
  framework: string | null;
  buildCommand: string | null;
  installCommand: string | null;
  devCommand: string | null;
  outputDirectory: string | null;
  rootDirectory: string | null;
  nodeVersion: string | null;
}

export interface MailAccount {
  email: string;
  /** Sender name shown to recipients (optional). */
  name?: string;
  /** Login user (usually the email itself). */
  user: string;
  /** 'google': signed in with Google (OAuth, no app password). Absent: password login. */
  auth?: 'google';
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
}
export interface MailStatus {
  /** The active mailbox has its password. */
  connected: boolean;
  /** The active mailbox (the one the panel shows). */
  account: MailAccount | null;
  /** Every mailbox connected in the app; the AI can use any of them. */
  accounts: MailAccount[];
}
export interface MailFolderView {
  path: string;
  name: string;
  /** \Inbox, \Sent, \Trash, \Junk, \Drafts, \Archive… (null for ordinary folders). */
  specialUse: string | null;
  unseen: number;
  messages: number;
}
export interface MailSummaryView {
  uid: number;
  from: string;
  to: string;
  subject: string;
  date: number;
  seen: boolean;
  flagged: boolean;
  attachments: boolean;
}
export interface MailListView {
  total: number;
  messages: MailSummaryView[];
}
export interface MailMessageView {
  uid: number;
  messageId: string | null;
  references: string[];
  from: string;
  replyTo: string;
  to: string;
  cc: string;
  subject: string;
  date: number;
  /** HTML body (inline images embedded); null for plain-text mail. */
  html: string | null;
  text: string;
  attachments: { index: number; filename: string; size: number; contentType: string }[];
}
export interface MailDraft {
  to: string;
  cc?: string;
  subject: string;
  text: string;
  inReplyTo?: string | null;
  references?: string[];
  /** UID in the Drafts folder this draft was opened from (replaced on save, removed on send). */
  draftUid?: number | null;
}
/** Where `mail.move` puts a message: special folders, found by their IMAP role. */
export type MailTarget = 'inbox' | 'junk' | 'trash' | 'archive';

export interface SupabaseStatus {
  connected: boolean;
  /** Where the token came from: pasted in the app, or the Supabase CLI login on this machine. */
  source: 'app' | 'cli' | null;
  orgs: { id: string; name: string }[];
  /** Supabase CLI on PATH (migrations and functions run in the terminal). */
  cli: boolean;
  /** The token is kept but the service could not be reached (why); the panel retries. */
  offline?: string;
  /** Accounts connected in the app (several at once); the panel and the AI use the active one. */
  accounts: { id: string; label: string }[];
  active: string | null;
}
export interface SupabaseProjectView {
  ref: string;
  name: string;
  orgId: string;
  region: string;
  /** ACTIVE_HEALTHY, INACTIVE (paused), COMING_UP, RESTORING… */
  status: string;
  created: number;
  dbVersion: string | null;
}
export interface SupabaseHealthView {
  name: string;
  healthy: boolean;
  status: string;
}
export interface SupabaseTableView {
  schema: string;
  name: string;
  /** Estimated row count. */
  rows: number;
  /** Row level security enabled. */
  rls: boolean;
}
export interface SupabaseQueryResult {
  columns: string[];
  /** Cells as text (null = SQL NULL); at most a few hundred rows. */
  rows: (string | null)[][];
  /** Rows the query returned (may be more than the rows sent). */
  total: number;
  ms: number;
}
export interface SupabaseFunctionView {
  slug: string;
  name: string;
  status: string;
  version: number;
  updated: number;
}
export interface SupabaseBucketView {
  id: string;
  name: string;
  public: boolean;
}
export interface SupabaseColumnView {
  name: string;
  type: string;
  nullable: boolean;
  default: string | null;
  pk: boolean;
}
export interface SupabaseUserView {
  id: string;
  /** Email, or phone for phone sign-ups. */
  email: string | null;
  provider: string;
  confirmed: boolean;
  created: number;
  lastSignIn: number | null;
}
export interface SupabaseMigrationView {
  version: string;
  name: string | null;
}
export interface SupabaseAuthConfig {
  siteUrl: string;
  /** Extra URLs auth may redirect to after login. */
  redirectUrls: string[];
  disableSignup: boolean;
  /** Users can sign in without confirming their email. */
  autoconfirm: boolean;
}
/** Auth emails Supabase sends; each has a subject and an HTML template. */
export type SupabaseEmailKind =
  'confirmation' | 'invite' | 'magic_link' | 'recovery' | 'email_change' | 'reauthentication';
export interface SupabaseSmtpConfig {
  host: string;
  port: string;
  user: string;
  /** Empty keeps the saved password (it is never read back). */
  pass: string;
  senderEmail: string;
  senderName: string;
}
export interface SupabaseEmailConfig {
  /** null: Supabase's built-in mailer (only for team members, a few emails per hour). */
  smtp: Omit<SupabaseSmtpConfig, 'pass'> | null;
  hasPass: boolean;
  /** Emails per hour the project may send. */
  rateLimit: number | null;
  templates: Record<SupabaseEmailKind, { subject: string; content: string }>;
}
export interface SupabaseBackupsView {
  /** Point in time recovery is on. */
  pitr: boolean;
  list: { at: number; status: string }[];
}
export interface SupabaseApiInfo {
  url: string;
  /** Public keys only (anon / publishable). */
  keys: { name: string; key: string }[];
}

export interface CompletionRequestView {
  path: string;
  language: string;
  prefix: string;
  suffix: string;
}

/** A memory kept between conversations (global, or for one project folder). */
/** Cloud sync with the user's own Supabase project (end-to-end encrypted). */
export interface CloudSyncStatus {
  connected: boolean;
  ref: string | null;
  projectName: string | null;
  /** Supabase account id (null: the active one). */
  account: string | null;
  deviceName: string | null;
  lastSync: number | null;
  lastError: string | null;
  /** Items brought in / sent in the last sync. */
  lastIn: number;
  lastOut: number;
  syncing: boolean;
}

export interface MemoryView {
  id: string;
  text: string;
  scope: 'global' | 'project';
  /** Absolute project folder (scope "project"). */
  project?: string;
  created: number;
  /** 2.4b: preferences, project, people or tools (guessed when it was not chosen). */
  category?: MemoryCategory;
}

/** 2.4b: the topics that are never saved, and the saved memories that touch them now. */
export interface MemorySensitiveView {
  settings: SensitiveSettings;
  /** Memories saved before their topic was turned on. */
  matching: { id: string; topic: string; term?: string }[];
}

/** 2.4a: the memory tidy-up (proposals waiting for approval, last run, automatic on/off). */
export interface MemoryTidyState {
  /** Runs by itself at night and when the app closes. */
  auto: boolean;
  running: boolean;
  lastRun?: number;
  /** The model that helped in the last run (none: rules only). */
  lastModel?: string;
  lastCost?: number;
  /** The model failed in the last run (the rules' proposals still came). */
  error?: string;
  proposals: import('./memoryTidy.js').TidyProposal[];
}

/** An external documentation site indexed for the AI (@Docs). */
export interface DocSourceView {
  id: string;
  name: string;
  url: string;
  pages: number;
  chunks: number;
  indexedAt: number | null;
  status: 'indexing' | 'ready' | 'error';
  error?: string;
  /** Indexed with embeddings (search by meaning) rather than words only. */
  embedded?: boolean;
}

/** A search result of the knowledge indexes (project code or docs). */
export interface KnowledgeHit {
  /** Project-relative path, or the page URL for docs. */
  source: string;
  start: number;
  end: number;
  title?: string;
  /** Docs source name. */
  label?: string;
  text: string;
  score: number;
}

/** Fase 1.5a: one choice of the "Auto" model ("provider/model" and why). */
export interface AutoLogView {
  ts: number;
  ref: string;
  role: string;
  kind: 'question' | 'edit' | 'refactor' | 'vision';
  tier: 'cheap' | 'mid' | 'strong';
  why: string[];
  candidates: number;
  reason: string;
}

export type AutoKindView = AutoLogView['kind'];
export type AutoTierView = AutoLogView['tier'];

/** Fase 1.5b: the editable rules of "Auto" (packages/core/src/autoRouter.ts AutoRules). */
export interface AutoRulesView {
  tiers: Record<AutoKindView, AutoTierView>;
  pins: Partial<Record<AutoKindView, string>>;
  refactorWords: string[];
  editWords: string[];
  shortPrompt: number;
  longPrompt: number;
  refactorFiles: number;
  local: 'free' | 'last' | 'never';
  exclude: string[];
  budgetDownshift: boolean;
}

/** What "Auto" would pick for a request (not logged). */
export interface AutoPreviewView {
  ref: string;
  kind: AutoKindView;
  tier: AutoTierView;
  why: string[];
  candidates: number;
  alternates: string[];
  reason: string;
}

/** The model spec of "Auto" (Varen picks the model of each turn). */
export const AUTO_MODEL = 'auto';

export interface ChatContext {
  source: string;
  content: string;
}

export type ToolDecision = 'approve' | 'deny' | 'always';

/** One project rule as the "active rules" panel shows it. */
export interface RuleView {
  path: string;
  name: string;
  kind: 'instructions' | 'zinarix' | 'cursor' | 'copilot' | 'legacy';
  applies: 'always' | 'glob' | 'manual';
  globs: string[];
  description: string;
}

export interface ActiveRulesView {
  /** Settings › AI › Project rules is on. */
  enabled: boolean;
  /** Rules that enter the prompt: why ("always", "folder", "mention" or the glob) and size. */
  active: (RuleView & { reason: string; tokens: number })[];
  /** Rules the agent is told about and may read when the task needs them. */
  available: RuleView[];
  /** Rules cut because the total went over the limit. */
  truncated: string[];
  /** Estimated tokens of all active rules. */
  tokens: number;
}

/** Fase 4: what the project (and ~/.zinarix) adds to the agent, as the chat shows it. */
export interface AgentKitView {
  /** "/" commands of .zinarix/commands (and .claude/commands). */
  commands: {
    name: string;
    description: string;
    argumentHint?: string;
    agent?: boolean;
    body: string;
    path: string;
  }[];
  agents: { name: string; description: string; model?: string; tools?: string[]; path: string }[];
  skills: { name: string; description: string; dir: string }[];
  hooks: { event: string; matcher: string; command: string; source: string }[];
  /** The user approved this exact set of hooks "always" for the folder. */
  hooksTrusted: boolean;
}

export interface ToolPreview {
  path?: string;
  before?: string;
  after?: string;
  command?: string;
  /** Browser tools: the page address and what the AI wants to do there. */
  url?: string;
  action?: string;
  /** Actions beyond the project: how risky, and what the user should know before approving. */
  risk?: 'medium' | 'high';
  warning?: string;
  /** High-risk: approved one at a time ("always" is not offered). */
  noAlways?: boolean;
  /** delegate_to_ai: the AI that would receive the task, and whether it may act. */
  delegate?: { model: string; mode: 'agent' | 'chat' };
  /** ask_user (Fase 3): a question with options instead of approve / deny. */
  question?: { question: string; options: string[]; multiple: boolean };
}

export interface FindingView {
  severity: 'crítico' | 'alto' | 'medio' | 'bajo';
  title: string;
  where?: string;
  detail?: string;
  fix?: string;
  category?: string;
}
export interface SecReportView {
  title: string;
  findings: FindingView[];
  notes: string[];
}
export type SecKind = 'project' | 'deps' | 'system' | 'site' | 'hash';

export interface ScanHitView {
  port: number;
  service: string;
  banner?: string;
  risky: boolean;
}
export interface ScanHostView {
  host: string;
  reverse?: string;
  openPorts: ScanHitView[];
}
export interface ScanResultView {
  hosts: ScanHostView[];
  public: boolean;
  scannedPorts: number;
}

export interface BrowserStateView {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The page is in the bookmarks. */
  bookmarked?: boolean;
  /** Favicon of the site (data: URL), when known. */
  icon?: string;
  /** Something the page tried that the built-in browser sent elsewhere. */
  notice?: 'googleSignIn';
  /** The last load failed: Chromium's error code and name, and the address it tried. */
  error?: { code: number; reason: string; url: string };
}

/** A page of the browser history (its latest visit) or a bookmark. */
export interface BrowserHistoryEntryView {
  url: string;
  title: string;
  at: number;
  visits: number;
  bookmark?: boolean;
}

export interface BrowserHistoryView {
  entries: BrowserHistoryEntryView[];
  /** Favicons by host (data: URLs). */
  icons: Record<string, string>;
}

/** One tab of the built-in browser: the user's own, or the one of an AI conversation. */
export interface BrowserTabView {
  id: string;
  title: string;
  url: string;
  loading: boolean;
  icon?: string;
  /** Conversation that owns the tab (null: the user's own tab). */
  owner: string | null;
  /** "Tú" or the model of the conversation that uses it. */
  label: string;
  ai: boolean;
}

export interface BrowserCookieInfo {
  count: number;
  importedAt: number | null;
  imported: number;
}

export interface BrowserCookieImport {
  imported: number;
  skipped: number;
  sites: number;
}

/** An installed browser cookies can be read straight from. */
export interface BrowserSourceView {
  id: string;
  name: string;
  family: 'chromium' | 'firefox';
}

/** Result of reading cookies straight from an installed browser. */
export interface BrowserDirectImport extends BrowserCookieImport {
  /** Cookies the browser encrypts with a key only it can use (Chrome/Edge app-bound). */
  appBoundBlocked: number;
  /** The browser's cookie file was locked: it must be closed first. */
  locked: boolean;
}

export interface BrowserTabsView {
  tabs: BrowserTabView[];
  active: string | null;
}

/** Fase 1.1b: the agents board as main sends it. */
export interface AgentsBoardSnapshot {
  /** The cards shown, column by column (filtered when list() got a filter). */
  cards: BoardCard[];
  view: BoardView;
  /** Main's clock when it was taken (elapsed times of running cards count from it). */
  now: number;
  /** Fase 1.1c: the window that gets it (its chat cards are `chat:<self>:<tab>`). */
  self?: number;
}

/** Fase 1.2b: what happened to "@agente texto" for one mentioned agent. */
export type AgentMessageResult =
  | {
      /** The id the chat sent (the agent's conversation id). */
      to: string;
      ok: true;
      /** Its name on the board. */
      name: string;
      /** Working now: it reads it at its next step (else at its next turn). */
      active: boolean;
    }
  | {
      to: string;
      ok: false;
      code: 'empty' | 'unknown' | 'ambiguous' | 'self' | 'rate' | 'loop' | 'full';
      error: string;
    };

export type ChatModelSettings = Pick<ChatRequestView, 'model' | 'reasoning'>;

export interface ChatRequestView {
  /** Agent mode: the model may read files, search, edit (with approval) and run commands (with approval). */
  agent?: boolean;
  /** Fase 3, with agent: plan = read-only until the plan is approved, auto = edits need no
   * approval, full = edits and commands need no approval (Fase 5B). */
  mode?: 'plan' | 'agent' | 'auto' | 'full';
  model?: string;
  history: ChatMessage[];
  prompt: string;
  context: ChatContext[];
  conversationId?: string;
  /** Folder this chat works in (absolute); omitted = the window's open folder. */
  folder?: string;
  /** Works in no folder at all (not even the window's open folder). */
  noFolder?: boolean;
  /** Images pasted or dropped into the message (base64 without the data: prefix). */
  images?: { mediaType: string; data: string }[];
  /** How hard the model should think (and show its reasoning); omitted = provider default. */
  reasoning?: 'low' | 'medium' | 'high';
  /** With agent: "Controlar la compu" is on (screen, mouse and keyboard without asking each
   * step; the window is minimized while the AI acts and a bar with Stop stays on screen). */
  computer?: boolean;
  /** With agent: "Tarea web" is on (the browser works alone; only decisive steps ask). */
  webTask?: boolean;
  /** "Tarea web" options (what asks, time limit, screenshots, notices). */
  webTaskOpts?: Partial<WebTaskOptions>;
  /** Language of the Varen window (the "Controlar la compu" bar uses it). */
  uiLang?: 'es' | 'en';
  /** "Mis bots": the bot this chat talks as (its instructions, knowledge and @Docs ride along). */
  bot?: string;
  /** "Ahorrador de tokens": shorter history and context, brief answers, earlier summaries. */
  saver?: boolean;
  /** Fase 1.1b: the chat tab sending it, so every turn of the tab is one card of the board. */
  tab?: { id: string; title?: string };
  /** Fase 1.7a: "/meta": work → check (these commands) → fix, until they pass or a limit. */
  goal?: {
    condition: string;
    commands: string[];
    maxRounds: number;
    maxUsd: number;
    maxMinutes: number;
    /** Fase 1.7b: "Hasta que pasen las pruebas": the Test Explorer's tests are a check too. */
    tests?: boolean;
  };
}

export interface EditRequestView {
  model?: string;
  instruction: string;
  path: string;
  language: string;
  selection: string;
  before: string;
  after: string;
}

export type ChatEventView =
  | { type: 'start'; provider: string; model: string; conversationId?: string }
  | { type: 'conversation'; id: string }
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'notice'; message: string; kind: string }
  /** "Avance de la IA": one plain sentence of what the work is doing (written by a cheap model). */
  | { type: 'progress'; text: string }
  | {
      type: 'cost';
      usd: number | null;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    }
  | { type: 'done'; stopReason: string }
  | { type: 'error'; message: string; code: string }
  | {
      type: 'tool_call';
      id: string;
      name: string;
      args: Record<string, unknown>;
      /** Set when a helper AI (delegate_to_ai) makes the call: its model. */
      agent?: string;
    }
  | {
      type: 'tool_approval';
      id: string;
      name: string;
      args: Record<string, unknown>;
      preview: ToolPreview;
    }
  | { type: 'tool_output'; id: string; chunk: string }
  | { type: 'tool_result'; id: string; ok: boolean; summary: string }
  /** 4.1d: the MCP App of the tool just called, drawn under its card. */
  | { type: 'tool_app'; id: string; app: McpAppView }
  /** open: also show it in the editor (a design the agent just created). */
  | { type: 'file_changed'; path: string; open?: boolean };

export type AppEvent =
  | { type: 'chat'; requestId: string; event: ChatEventView }
  /** "Automatizar": a scheduled task ran, or tasks / bots changed. */
  | { type: 'automations'; status: AutomationsStatus }
  | { type: 'term:data'; id: number; data: string }
  | { type: 'term:exit'; id: number; code: number }
  /**
   * Something changed in the open folder. `paths` (relative, "/" separated) lists what, when
   * it is known and short enough; without it, anything may have changed.
   */
  | { type: 'fs:changed'; paths?: string[] }
  | { type: 'workspace'; workspace: WorkspaceInfo | null }
  | { type: 'command'; command: string }
  | { type: 'browser:state'; state: BrowserStateView }
  | { type: 'browser:tabs'; view: BrowserTabsView }
  /** An agent started using the browser: the UI should show the browser (that tab). */
  | { type: 'browser:show'; tab?: string }
  /** A link was opened in the built-in browser: the UI shows the browser (no AI notice). */
  | { type: 'browser:focus' }
  /** The system asked Varen to open this file (workspace path): show it in the editor. */
  | { type: 'open:file'; path: string }
  /** The system asked Varen to open a video or audio file (absolute): Video Studio. */
  | { type: 'open:media'; path: string }
  /** An e-mail link (mailto:) opened from the system: a draft in the Mail panel. */
  | { type: 'open:mailto'; url: string }
  | { type: 'scan:progress'; requestId: string; done: number; total: number }
  /** Another window changed shared settings (models, keys, theme, preferences, license). */
  | { type: 'settings:changed' }
  /** 0B.3: another window saved keybindings.json. */
  | { type: 'keybindings:changed' }
  /** A conversation got its short AI-written title. */
  | { type: 'chat:title'; conversationId: string; title: string }
  /**
   * A new version: downloading / ready to restart into (installers that update themselves),
   * or just available, with where to download it (other installs).
   */
  | { type: 'update'; state: 'available' | 'ready'; version: string; url?: string }
  /** A message from the app's owner (app-config.json), shown once. */
  | { type: 'notice'; id: string; text: string; url?: string }
  /** A Video Studio export changed state or progressed. */
  | { type: 'video:job'; job: VideoJobView }
  /** Fase 13B: the agent asks Video Studio to read or edit (answer with video.agentDone). */
  | {
      type: 'video:agent';
      requestId: string;
      name: string;
      args: Record<string, unknown>;
      /** Only describe the change (approval card): commit nothing. */
      dry: boolean;
    }
  /** Fase 13B: the agent stopped waiting for this request (canceled turn). */
  | { type: 'video:agentAbort'; requestId: string }
  /** Fase 4: the global "stop recording" shortcut was pressed. */
  | { type: 'video:recStop' }
  /** Fase 4C: progress (0–1) of the proxy being made for this file. */
  | { type: 'video:proxy'; path: string; progress: number }
  /** The paired phone asked for something (see PhoneAction). */
  | { type: 'phone'; action: PhoneAction }
  /** The phone remote changed (started, stopped, a phone paired, new PIN). */
  | { type: 'phone:status'; status: PhoneStatus }
  /** This window is (or stops being) the one the phone controls: it sends its chats then. */
  | { type: 'phone:target'; on: boolean }
  /** A Telegram or Discord bot connected, failed or got a new linked chat. */
  | { type: 'bots:status'; status: BotsStatus }
  /** WhatsApp Web changed (unread count, chat open, control, answers waiting). */
  | { type: 'whatsapp:status'; status: WhatsAppStatus }
  /** The auto review (Revisión automática) reviewed a project, started or stopped, or its settings changed. */
  | { type: 'watch:status'; status: WatchStatus }
  /** The debug session of this window changed (state, stop, output). */
  | { type: 'debug'; event: DebugEvent }
  /** A test run of this window started, printed something or finished. */
  | { type: 'tests'; event: TestEvent }
  /** Fase 2A (plan de funciones): a notebook kernel changed state or a cell sent output. */
  | { type: 'notebook'; event: NotebookEvent }
  /** Fase 2B (plan de funciones): a followed container log sent lines or ended. */
  | { type: 'docker'; event: DockerEvent }
  /** Fase 5A (plan de funciones): PlatformIO build output, serial monitor data and state. */
  | { type: 'pio'; event: PioEvent }
  /** Fase 1B: download of a background-removal model (done / error at the end). */
  | {
      type: 'bg:progress';
      id: BgModelId;
      got: number;
      total: number;
      done?: boolean;
      error?: string;
    }
  /**
   * Fase 1B: the image editor's long jobs — downloading the upscale model (no requestId), an
   * upscale on this PC (tiles done / total) or a cloud job (stage).
   */
  | {
      type: 'photo:progress';
      requestId?: string;
      done: number;
      total: number;
      stage?: 'sending' | 'waiting' | 'downloading';
      finished?: boolean;
      error?: string;
    }
  | { type: 'games'; event: GamesEvent }
  /** Fase 5B (plan de funciones): a followed device log sent lines or ended. */
  | { type: 'mobile'; event: MobileEvent }
  /** Extensions were installed, removed, enabled or disabled (in any window). */
  | { type: 'extensions:changed' }
  /** Errors/warnings a language server found in a file (LSP Diagnostic[], zx-ws:/ URIs). */
  | { type: 'lsp:diagnostics'; path: string; diagnostics: unknown[] }
  /** A language server started, is missing, failed… */
  | { type: 'lsp:status'; status: LspStatus }
  /** A language server asks to change files (WorkspaceEdit); answer with lsp.applyEditResult. */
  | { type: 'lsp:applyEdit'; id: number; edit: unknown }
  /** Memories or indexed docs changed (added, removed, a crawl progressed). */
  | { type: 'knowledge:changed' }
  /** 2.4a: the memory tidy-up changed; `fresh` new proposals from an automatic run. */
  | { type: 'memory:tidy'; state: MemoryTidyState; fresh: number }
  /** 2.1b: the project wiki (.zinarix/wiki) was updated (on request or in the background). */
  | { type: 'knowledge:wiki'; result: WikiUpdateResult }
  /** 4.1b: an MCP resource a chat watches changed ("@mcp:<server>:<uri>"). */
  | { type: 'mcp:resourceUpdated'; server: string; uri: string }
  /** 4.1c: an MCP server asks for a form or an AI answer; askDone = answered elsewhere / gone. */
  | { type: 'mcp:ask'; ask: McpAskView }
  | { type: 'mcp:askDone'; id: string }
  /** 4.1c: a sampling refused without asking: "budget" used up, or "none" (no model). */
  | { type: 'mcp:askNotice'; server: string; reason: string }
  | { type: 'mcp:serverStatus'; status: McpServeStatus }
  /** 4.3a: a plugin was installed, removed, turned on or off. */
  | { type: 'plugins:changed'; plugins: PluginView[] }
  /** 2.2b: the agent's diagram tool asks this window to draw Mermaid (answer with diagramDone). */
  | { type: 'diagram:render'; requestId: string; source: string }
  /** A cloud sync ended (conv: conversations came in from another PC). */
  | { type: 'cloud:status'; status: CloudSyncStatus; conv: boolean }
  /** The help assistant (Ayuda de Varen) streamed part of an answer. */
  | { type: 'helper'; requestId: string; event: HelperEvent }
  /** Progress of a local model download for the help assistant. */
  | { type: 'helper:pull'; event: HelperPullEvent }
  /** Fase 5: the background tasks changed (state, cost, an approval waiting…). */
  | { type: 'tasks'; status: TasksStatusView }
  /**
   * F6.2.3: words for the window's screen reader (the computer-control bar cannot take the
   * focus, so its steps are said by the chat's window).
   */
  | { type: 'announce'; text: string; urgent?: boolean; level?: 'brief' | 'full' }
  /** 1.3b: progress or result of judging a best-of-N group. */
  | { type: 'judge'; report: JudgeReportView }
  /** 3.2a: something of a voice conversation (state, audio, captions, a request for the agent). */
  | { type: 'voice'; key: string; event: VoiceServerEvent }
  /** 3.3: how far "Escuchar el resumen" got (gathering, writing, voice). */
  | { type: 'audioSummary'; requestId: string; stage: 'gather' | 'write' | 'voice' }
  /** Fase 1.1b: the agents board changed (only to windows that called agents.subscribe). */
  | { type: 'agents'; snapshot: AgentsBoardSnapshot }
  /** Fase 1.1c: "Abrir chat" on the board of another window: show this chat tab. */
  | { type: 'agents:focus'; tab: string }
  /** Fase 1.1d: approvals waiting on the board changed (every window: the status bar). */
  | { type: 'agents:pending'; n: number }
  /** 4.4a: an external agent's ACP session changed (the window it runs in). */
  | { type: 'acp:session'; session: AcpSessionView }
  /** Fase 6: progress of a code review. */
  | { type: 'review:progress'; requestId: string; progress: ReviewProgressView }
  /** Fase 9: stream of a Playground run (one per model when comparing). */
  | { type: 'playground'; requestId: string; event: PlaygroundEvent }
  | { type: 'media'; requestId: string; event: GenEvent }
  /** Fase 4D: progress of a talking avatar (voice, lip sync, render, upload, waiting…). */
  | { type: 'avatar'; requestId: string; stage: string; percent?: number }
  /** Fase 14: progress (0–1) of a Blender render. */
  | { type: 'scene3d'; requestId: string; progress: number }
  /** Fase 14: the agent asks this window's viewer to render a scene (answer with agentDone). */
  | {
      type: 'scene3d:agent';
      requestId: string;
      scene: Scene3D;
      name: string;
      format: Render3DFormat;
    }
  /** Fase 14: a 3D render to put into Video Studio (library and timeline). */
  | { type: 'scene3d:imported'; path: string }
  /** Fase 14: the agent reads / edits / renders the scene open in the 3D editor (agentDone). */
  | { type: 'scene3d:edit'; requestId: string; name: string; args: Record<string, unknown> }
  /** Fase 14: progress of a 3D model generation (Replicate). */
  | { type: 'gen3d'; requestId: string; event: Gen3DEvent }
  /** Developer mode: a new line of the log, already redacted (while `dev.logFollow(true)`). */
  | { type: 'dev:log'; line: string };

export interface Render3DResult {
  path: string;
  format: Render3DFormat;
  frames: number;
  ms: number;
}

/** Whether the help assistant can answer locally (Ollama running and its model downloaded). */
export interface HelperStatus {
  ollama: 'running' | 'down';
  /** Ollama found on disk (when it is down: installed but not open, or not installed). */
  installed: boolean;
  model: string;
  hasModel: boolean;
  /** Models already downloaded in Ollama. */
  models: string[];
  /** Pieces of documentation the assistant knows. */
  chunks: number;
}

export type HelperEvent =
  | { type: 'sources'; sources: string[] }
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

export interface HelperPullEvent {
  requestId: string;
  status: string;
  completed?: number;
  total?: number;
  done?: boolean;
  error?: string;
}

/** Something the Watcher thinks should be fixed (a bug, a risk) or improved. */
export interface WatchItem {
  kind: 'fix' | 'improve';
  title: string;
  detail: string;
  /** Workspace-relative file (maybe with ":line"), when the advice is about one place. */
  file?: string;
}

/** One review of a project by the Watcher. */
export interface WatchReport {
  id: string;
  ts: number;
  /** Absolute folder of the project, and its name. */
  project: string;
  name: string;
  summary: string;
  items: WatchItem[];
  model: string;
  usd: number | null;
  seen: boolean;
}

export interface WatchSettings {
  /** Keeps watching the open projects (checks are free; only reviews use tokens). */
  enabled: boolean;
  /** Least minutes between two AI reviews. */
  everyMin: number;
  /** Most AI reviews in a day. */
  maxPerDay: number;
  /** "provider/model" for the reviews; null = the chat model. */
  model: string | null;
}

export interface WatchStatus {
  settings: WatchSettings;
  /** Project being reviewed right now. */
  busy: string | null;
  lastReview: number | null;
  /** When the next review may happen (if something changes by then). */
  nextAt: number | null;
  reviewsToday: number;
  lastError: string | null;
  /** Newest first. */
  reports: WatchReport[];
}

/** Whose messages of an allowed WhatsApp chat are orders: yours, the other person's, or both. */
export type WhatsAppWho = 'me' | 'them' | 'all';

/** A WhatsApp chat allowed to control Varen. */
export interface WhatsAppChat {
  id: string;
  title: string;
  who: WhatsAppWho;
  /** Answers waiting for this chat to be open (in status only). */
  pending?: number;
}

/** WhatsApp Web inside Varen, and the chats of it that control Varen (optional). */
export interface WhatsAppStatus {
  /** The page is loaded (it keeps running when its tab is closed). */
  open: boolean;
  /** Logged in (the chat list shows); false while it asks for the QR; unknown before it loads. */
  logged?: boolean;
  /** Control from WhatsApp is on. */
  control: boolean;
  /** The chats Varen listens to ("Message yourself", or people the user trusts). */
  chats: WhatsAppChat[];
  /** The chat open in the page right now. */
  current?: { id: string; title: string };
  /** The phone remote runs (the control needs it, like the Telegram and Discord bots). */
  linked: boolean;
  /** Answers waiting for their chat to be open. */
  pending: number;
  /** Unread chats, as the page title says. */
  unread: number;
  /** Last orders received and answers written, newest last. */
  log: WhatsAppEvent[];
}

export interface WhatsAppEvent {
  at: number;
  dir: 'in' | 'out' | 'info';
  text: string;
  /** Name of the chat it came from or went to. */
  chat?: string;
}

/** Remote control from a phone on the same network (a page served by the app). */
/** The Android app of the phone remote (apps/remote-android), attached to every release. */
export const REMOTE_APP_APK =
  'https://github.com/abrahamtobal120-sudo/zinarix-studio/releases/latest/download/Varen-Remote.apk';

export interface PhoneStatus {
  running: boolean;
  /**
   * Link for the Android app on the same network: https://<LAN IP>:<port>/#fp=<SHA-256 of the
   * server's certificate>. The app only accepts that certificate (D1).
   */
  url?: string;
  /** SHA-256 of the server's certificate (64 hex), the one `url` carries. */
  fingerprint?: string;
  /** Plain http address for a browser on the same network, only when `lanBrowser` is on. */
  browserUrl?: string;
  /** The browser on the local network may use plain http (D1 transition; off by default). */
  lanBrowser?: boolean;
  /** Download of the Android app from this computer (when this Varen ships it). */
  apkUrl?: string;
  /** Code the phone asks for once; changes after too many wrong tries. */
  pin?: string;
  /** Phones paired (they stay paired after a restart). */
  phones: number;
  /** The paired phones. */
  devices?: PhoneDevice[];
  /** It turns on by itself when Varen opens (it was on when it closed). */
  autostart?: boolean;
  /** Address of the user's own Cloudflare tunnel, when set (the link never changes). */
  fixedHost?: string;
  /** What the paired phones may use besides the chats (both on unless turned off). */
  allow?: PhoneAllow;
  /** Access from anywhere (a Cloudflare tunnel), when it was turned on. */
  remote?: {
    /** Link to open on the phone from any network (carries the pairing key after #). */
    url?: string;
    /** What it is doing while it starts (downloading, connecting). */
    progress?: string;
    error?: string;
    /** It goes through the user's own tunnel (fixed address). */
    fixed?: boolean;
    /** `url` never changes: own domain, or the permanent link of the Varen website. */
    permanent?: boolean;
    /** Why the free link has no permanent version (GitHub CLI missing or signed out). */
    relayError?: string;
  };
  error?: string;
}

/** Extras of the phone remote the user can turn off on the computer. */
export interface PhoneAllow {
  /** Browse, read, edit, create and delete files of the open project. */
  files: boolean;
  /** See and type into the terminals, and open new ones. */
  terminal: boolean;
  /** Git changes, diffs, commit, pull and push of the open project. */
  git: boolean;
  /** Change Varen's settings (models per task, theme, editor, budgets). Missing = on. */
  config?: boolean;
}

/** Varen's settings as the phone's "Configuración" screen shows and changes them. */
export interface PhoneConfigView {
  version: string;
  defaultModel: string | null;
  roles: { chat?: string; agent?: string; inline?: string };
  localOnly: boolean;
  theme: ThemeId;
  themes: readonly ThemeId[];
  prefs: Pick<Prefs, PhonePrefKey>;
  zoomSteps: number[];
  /** Spent per provider (USD), today and this month, with the budgets. */
  usage: {
    today: { provider: string; name: string; costUsd: number; requests: number }[];
    month: { provider: string; name: string; costUsd: number; requests: number }[];
    todayUsd: number;
    monthUsd: number;
    budgets: Record<string, { daily?: number; monthly?: number }>;
  };
  /** Connected providers (no keys, only names and whether they are local). */
  providers: { id: string; name: string; local: boolean }[];
}

/** Preferences the phone may change (no keybindings, fonts or commands). */
export const PHONE_PREF_KEYS = [
  'uiZoom',
  'fontSize',
  'tabSize',
  'wordWrap',
  'minimap',
  'lineNumbers',
  'formatOnSave',
  'autoSave',
  'inlineCompletions',
  'nextEdit',
  'autoImport',
  'projectRules',
  'lsp',
  'helperBubble',
  'windowEffects',
  'taskParallel',
] as const;
export type PhonePrefKey = (typeof PHONE_PREF_KEYS)[number];

/** A change the phone asks for (one field at a time is enough). */
export interface PhoneConfigPatch {
  defaultModel?: string;
  role?: { role: 'chat' | 'agent' | 'inline'; ref: string | null };
  localOnly?: boolean;
  theme?: ThemeId;
  prefs?: Partial<Pick<Prefs, PhonePrefKey>>;
  /** No daily and no monthly = remove the budget. */
  budget?: { provider: string; daily?: number; monthly?: number };
}

/** A phone paired with the remote (kept across restarts). */
export interface PhoneDevice {
  id: string;
  /** "Android · Chrome", or the name the user gave it. */
  name: string;
  /** Paired at (ms). */
  at: number;
  /** Last request (ms). */
  seen?: number;
  /** Paired through the link from anywhere. */
  remote?: boolean;
}

/** What the phone shows: the chats of the window and the one being controlled. */
export interface PhoneSnapshot {
  chats: { id: string; title: string; busy: boolean; waiting: boolean }[];
  chatId: string;
  agent: boolean;
  /** How the chat works: ask / plan / agent / auto / full (see agentModes.ts). */
  mode?: PhoneChatMode;
  /** The chat's own model ("provider/model"); null = the app default. */
  model?: string | null;
  /** The model that answers now (its own, or the default for the mode). */
  shownModel?: string | null;
  /** Messages waiting for the current answer to end. */
  queued?: number;
  busy: boolean;
  turns: {
    role: 'user' | 'assistant';
    text: string;
    error?: string;
    /** The model that wrote the answer. */
    model?: string;
    tools: { id: string; title: string; status: 'running' | 'approval' | 'ok' | 'error' }[];
  }[];
  /** The open windows (one folder each); the phone switches between them. Added by main. */
  windows?: PhoneWindow[];
  /** Spent today on every provider (USD). Added by main. */
  todayUsd?: number;
}

/** The chat modes, as the phone names them (same values as ChatMode). */
export type PhoneChatMode = 'ask' | 'plan' | 'agent' | 'auto' | 'full';

/** A connected model, as the phone's model picker lists it. */
export interface PhoneModel {
  /** "provider/model". */
  ref: string;
  provider: string;
  label: string;
  /** Runs on this computer (free, works offline). */
  local: boolean;
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
  context: number | null;
  /** USD per million tokens. */
  inputPrice: number | null;
  outputPrice: number | null;
}

/** What the phone's model picker shows. */
export interface PhoneModels {
  models: PhoneModel[];
  defaultModel: string | null;
  roles: { chat?: string; agent?: string; inline?: string };
  errors: { provider: string; error: string }[];
}

/** A window of Varen as the phone lists it (its tabs of projects). */
export interface PhoneWindow {
  id: number;
  /** Folder name ('' when the window has no folder open). */
  name: string;
  path?: string;
  /** It is the window the phone controls now. */
  current: boolean;
}

/** A project folder that was opened or cloned on this computer. */
export interface PhoneRepo {
  path: string;
  name: string;
  branch: string;
  /** Files changed and not committed. */
  changes: number;
  /** Commits not pushed / not pulled yet (against the upstream, as of the last fetch). */
  ahead: number;
  behind: number;
  /** It is the folder open in the window the phone controls. */
  open: boolean;
  git: boolean;
  error?: string;
}

/** Chat apps that can control Varen through an official bot (see Settings → Phone). */
export type BotKind = 'telegram' | 'discord';

export interface BotView {
  /** A token is saved (it connects whenever the phone remote is on). */
  saved: boolean;
  connected: boolean;
  /** The bot's user name (@name on Telegram). */
  name?: string;
  /** Discord: link to add the bot to a server (DMs need a server in common). */
  invite?: string;
  /** Chats linked with the PIN. */
  paired: number;
  error?: string;
}

export type BotsStatus = Record<BotKind, BotView>;

export type PhoneAction =
  | { kind: 'send'; text: string }
  | { kind: 'decide'; toolCallId: string; decision: 'approve' | 'deny' }
  | { kind: 'stop' }
  | { kind: 'select'; chatId: string }
  | { kind: 'newChat' }
  | { kind: 'agent'; on: boolean }
  /** Change how the current chat works (ask / plan / agent / auto / full). */
  | { kind: 'mode'; mode: PhoneChatMode }
  /** The model of the current chat (null = the app default). */
  | { kind: 'model'; ref: string | null }
  | { kind: 'closeChat'; chatId: string }
  /** Drop the messages waiting for the current answer. */
  | { kind: 'clearQueue' }
  /** Control another window (another open folder) from now on. Handled by main. */
  | { kind: 'window'; id: number }
  /** Open a project file in the editor of the computer (path relative to the project). */
  | { kind: 'openFile'; path: string };

/** 4.3a: an installed plugin (Settings → Plugins). */
export interface PluginView {
  name: string;
  version?: string;
  description: string;
  author?: string;
  /** The format it was written in: Varen, Claude Code, a Kiro Power or a plain folder. */
  format: 'zinarix' | 'claude' | 'kiro' | 'folder';
  dir: string;
  enabled: boolean;
  skills: string[];
  commands: string[];
  agents: string[];
  hooks: number;
  mcpServers: string[];
  /** What the plugin has that Varen does not use. */
  warnings: string[];
  /** 4.3b: the values it asks for (userConfig), and the required ones still without one. */
  inputs: StoreInput[];
  missing: string[];
  /** It no longer loads (edited or broken by hand). */
  error?: string;
  /** 4.3c: the security review (its worst finding) and the tokens it adds to every message. */
  risk?: ScanRisk;
  cost?: number;
  /** An MCP server of it is not connected yet: its tools are not counted. */
  costPending?: boolean;
}

/** An MCP server of the global config or of the open project (Settings → MCP). */
export interface McpServerView {
  id: string;
  name: string;
  /** 4.3a: "plugin" = a server of an installed plugin (`plugin` says which). */
  scope: 'global' | 'project' | 'plugin';
  plugin?: string;
  kind: 'stdio' | 'http';
  target: string;
  /** "auth": a remote server waiting for the user to sign in (OAuth). */
  state: 'off' | 'connecting' | 'connected' | 'error' | 'untrusted' | 'auth';
  error?: string;
  /**
   * 4.1d: allow / ask / block per tool; `app`: it has an MCP App; `appOnly`: only its view may
   * call it (never offered to the agent).
   */
  tools: {
    name: string;
    description?: string;
    permission: McpToolPermission;
    app?: boolean;
    appOnly?: boolean;
  }[];
  /** 4.1d: the server's default permission for its tools. */
  permission: McpToolPermission;
  disabled: boolean;
  /** OAuth of a remote server (absent when it does not use it). */
  auth?: { signedIn: boolean; issuer?: string; scope?: string; expiresAt?: number };
  /** 4.1b: how many resources ("@mcp:") and prompts ("/") it offers (absent: none). */
  resources?: number;
  prompts?: number;
  /** 4.1c: sampling: allowed without asking, spent today and the daily budget (US$). */
  sampling?: McpSamplingStatus;
}

/** The open project's MCP file (.zinarix/mcp.json or .cursor/mcp.json). */
export interface McpProjectView {
  root: string;
  file: string | null;
  trusted: boolean;
  errors: string[];
}

/** The permanent local bridge to the connected models (Blender's add-on, web apps). */
export interface BridgeState {
  permanent: boolean;
  /** OpenAI-style base URL while open, e.g. http://127.0.0.1:47815/v1; null = closed. */
  url: string | null;
  /** Bearer token, only while the permanent bridge is open. */
  token: string | null;
  /** Web origins allowed to call it from a browser (loopback ones always are). */
  origins: string[];
}

export interface AvatarResultView {
  path: string;
  provider: AvatarRequest['provider'];
  seconds: number;
  ms: number;
  warnings: string[];
}

/** 3.3: a voice the audio summary may use. */
export interface AudioSummaryVoice {
  provider: string;
  model: string;
  label: string;
  providerName: string;
  local: boolean;
  voices: string[];
  /** What a typical summary (about 1500 characters) costs with it. */
  estimate: GenEstimate;
}

/** 4.2a: Varen as an MCP server (Settings → MCP). */
export interface McpServeStatus {
  /** The setting "Exponer Varen por MCP". */
  enabled: boolean;
  /** The bridge is listening (`omni mcp` can reach the app). */
  listening: boolean;
  /** Why it could not start. */
  error?: string;
  /** The tools other agents get. */
  tools: string[];
  /** 4.2b: every tool that can be exposed, by group (the editable white list). */
  catalog: {
    group: string;
    tools: {
      name: string;
      /** On without changes. */
      byDefault: boolean;
      /** On now (default or turned on, and not turned off). */
      on: boolean;
      /** Its integration is connected (else it is not offered even when on). */
      available: boolean;
    }[];
  }[];
  /** 4.2b: the local HTTP server (setting mcpServerHttp). */
  http: {
    enabled: boolean;
    listening: boolean;
    url: string;
    error?: string;
  };
  /** Agents connected now. */
  connections: {
    id: number;
    /** 4.2b: `omni mcp` (stdio) or local HTTP. */
    via: 'stdio' | 'http';
    /** "Claude Code", "Cursor"… */
    client: string;
    version?: string;
    /** The folder the agent works in. */
    cwd: string;
    since: number;
    calls: number;
  }[];
}

export interface OmniApi {
  /** "Automatizar": scheduled tasks, "Mis bots" and the website widget. */
  automations: {
    status(): Promise<AutomationsStatus>;
    createTask(input: AutoTaskInput): Promise<AutomationsStatus>;
    updateTask(id: string, input: AutoTaskInput): Promise<AutomationsStatus>;
    setEnabled(id: string, on: boolean): Promise<AutomationsStatus>;
    deleteTask(id: string): Promise<AutomationsStatus>;
    runNow(id: string): Promise<AutomationsStatus>;
    cancel(id: string): Promise<AutomationsStatus>;
    clearRuns(task?: string): Promise<AutomationsStatus>;
    createBot(input: BotInput): Promise<{ status: AutomationsStatus; id: string }>;
    updateBot(id: string, input: BotInput): Promise<AutomationsStatus>;
    deleteBot(id: string): Promise<AutomationsStatus>;
    /** Saves the bot as a .zinarix-bot.json file (save dialog); false when cancelled. */
    exportBot(id: string): Promise<boolean>;
    /** Opens a .zinarix-bot.json file (open dialog) and adds it; null when cancelled. */
    importBot(): Promise<{ status: AutomationsStatus; id: string } | null>;
    /** Writes the bot as a subagent of the open folder (.zinarix/agents/<name>.md). */
    saveAsAgent(id: string): Promise<string>;
    /** Writes the website widget into a folder the user picks; null when cancelled. */
    exportWidget(id: string): Promise<{ dir: string; files: string[] } | null>;
    /** Publishes the widget on the connected Vercel account. sendKey = store the provider
     * key as BOT_API_KEY (encrypted) in the Vercel project (the user confirmed it). */
    publishWidget(
      id: string,
      sendKey: boolean,
    ): Promise<{ status: AutomationsStatus; url: string; keySet: boolean }>;
    /** Where results can be delivered right now (bots connected, WhatsApp chat linked). */
    deliveries(): Promise<{ telegram: boolean; discord: boolean; whatsapp: boolean }>;
  };
  /** Panel de Edición: the visual editor of the open folder's pages. */
  design: {
    open(): Promise<DesignSessionView>;
    close(): Promise<void>;
    apply(op: DesignOp): Promise<DesignApplyResult>;
    undo(): Promise<DesignApplyResult | null>;
    redo(): Promise<DesignApplyResult | null>;
    /** The page changed on disk since the preview loaded it. */
    stale(file: string): Promise<boolean>;
    /**
     * How a framework project is shown: its dev server at `url` (live), its built files
     * (built) or nothing yet (none). `dir` is the app's folder ("" = the project).
     */
    show(how: {
      mode: 'live' | 'built' | 'none';
      dir: string;
      url?: string;
    }): Promise<DesignSessionView>;
    /** Address of a dev server answering on this computer, the app's usual one first. */
    detect(dir: string): Promise<string | null>;
  };
  mcp: {
    status(): Promise<{ servers: McpServerView[]; project: McpProjectView | null }>;
    /** Text of the global mcp.json. */
    config(): Promise<string>;
    /** Saves the global mcp.json; returns the problems found in it. */
    saveConfig(text: string): Promise<{ errors: string[] }>;
    restart(id: string): Promise<void>;
    setEnabled(name: string, on: boolean): Promise<void>;
    /** Trusts (runs) or stops trusting the open project's MCP file. */
    trustProject(on: boolean): Promise<void>;
    /** Signs in to a remote server with OAuth (opens the browser; resolves once signed in). */
    login(id: string): Promise<void>;
    /** Stops waiting for the browser of a sign-in in progress. */
    cancelLogin(id: string): Promise<void>;
    /** Signs out of a remote server (forgets its tokens). */
    logout(id: string): Promise<void>;
    /** 4.1b: the resources of the connected servers ("@mcp:<server>:<uri>" in the chat). */
    resources(): Promise<McpResourceView[]>;
    /**
     * 4.1b: reads a resource as text; `watch` subscribes to it (when the server allows it) so
     * its changes arrive as "mcp:resourceUpdated" until unwatchResource().
     */
    readResource(
      server: string,
      uri: string,
      watch?: boolean,
    ): Promise<{ text: string; name: string; watched: boolean }>;
    unwatchResource(server: string, uri: string): Promise<void>;
    /** 4.1b: the prompts of the connected servers ("/<server>:<prompt>" in the chat). */
    prompts(): Promise<McpPromptView[]>;
    /** 4.1b: runs a prompt with its arguments; returns the message to send. */
    getPrompt(
      server: string,
      command: string,
      args: Record<string, string>,
    ): Promise<{ text: string; description?: string }>;
    /** 4.1c: the forms and sampling permissions waiting for the user. */
    asks(): Promise<McpAskView[]>;
    /** 4.1c: answers one; false when it is gone (answered in another window, cancelled). */
    answer(id: string, answer: McpAskAnswer): Promise<boolean>;
    /** 4.1c: the server asks again before each sampling. */
    revokeSampling(id: string): Promise<void>;
    /** 4.1d: allow / ask / block one tool of a server ("*" = all of its tools). */
    setToolPermission(id: string, tool: string, permission: McpToolPermission): Promise<void>;
    /** 4.1d: the call an MCP App shows (null: the view is no longer available). */
    appData(token: string): Promise<McpAppData | null>;
    /**
     * 4.1d: tools/call from an MCP App. "Ask" tools answer { needsConfirm } until the window
     * asked the user and calls again with confirmed = true.
     */
    appCall(
      token: string,
      tool: string,
      args: Record<string, unknown>,
      confirmed: boolean,
    ): Promise<{ needsConfirm: true } | { result: unknown }>;
    /** 4.1d: resources/read from an MCP App (its own server only). */
    appRead(token: string, uri: string): Promise<unknown>;
    /** 4.2a: Varen as an MCP server (`omni mcp`): whether it listens and who is connected. */
    serverStatus(): Promise<McpServeStatus>;
    /** 4.2b: the token of the local HTTP server (renew: a new one; old sessions end). */
    serverHttpToken(renew?: boolean): Promise<string>;
  };
  /** 4.3a: plugins (skills, commands, hooks, subagents and MCP servers in one folder). */
  plugins: {
    list(): Promise<PluginView[]>;
    /**
     * Installs from a folder or a .zip: `path` when given, else the system dialog of `kind`.
     * null = the dialog was closed. A plugin with the same name is replaced (updated).
     */
    install(
      kind: 'folder' | 'zip',
      path?: string,
      opts?: { acceptRisk?: boolean },
    ): Promise<PluginView[] | null>;
    /**
     * 4.3c: reviews a folder or a .zip before installing it (security and context cost):
     * `path` when given, else the system dialog of `kind`. null = the dialog was closed.
     */
    inspect(
      kind: 'folder' | 'zip',
      path?: string,
    ): Promise<{ path: string; reviews: PluginReview[] } | null>;
    /** 4.3c: the review of an installed plugin. */
    review(name: string): Promise<PluginReview | null>;
    remove(name: string): Promise<void>;
    setEnabled(name: string, on: boolean): Promise<void>;
    /** Opens the plugin's folder in the system file manager. */
    reveal(name: string): Promise<void>;
  };
  /** 4.3b: the plugin store (signed catalog/plugins.json). */
  store: {
    status(): Promise<StoreStatus>;
    /** Looks for a newer signed catalog (kept only when it verifies and is not older). */
    refresh(): Promise<StoreStatus>;
    /**
     * Installs or updates one entry. `values` answers its inputs (sensitive ones go to the
     * keychain); a missing key keeps a saved value, null clears it.
     */
    install(
      id: string,
      values?: Record<string, string | null>,
      opts?: { acceptRisk?: boolean },
    ): Promise<{ kind: 'plugin' | 'acp'; name: string; version?: string }>;
    /** 4.4b: removes an ACP agent installed from the store. */
    remove(id: string): Promise<void>;
    /** 4.3c: the review of an entry before installing it. */
    inspect(id: string): Promise<PluginReview>;
    updateAll(): Promise<{ updated: string[]; failed: { id: string; error: string }[] }>;
    /** Changes the values of an installed entry. */
    configure(id: string, values: Record<string, string | null>): Promise<void>;
    /** Opens a page the catalog lists (its home page, where to get a key). */
    open(url: string): Promise<void>;
  };
  /** 4.5a: import settings, keybindings, theme, snippets and extensions from another editor. */
  editorImport: {
    /** VS Code, Insiders, VSCodium, Cursor, Windsurf and JetBrains IDEs found on this PC. */
    detect(): Promise<EditorSourceView[]>;
    /** A folder chosen by hand (a VS Code User folder or a JetBrains config folder). */
    pickFolder(): Promise<EditorSourceView | null>;
    /** What importing one source would do (extensions looked up in Open VSX). */
    plan(id: string): Promise<ImportPlan>;
    /** Does what the person kept; `ui.extTheme` is the extension theme in use, for undo. */
    apply(id: string, choice: ImportChoice, ui: { extTheme: string | null }): Promise<ImportResult>;
    /** The last import that can be undone. */
    last(): Promise<{ at: number; source: string } | null>;
    /** Puts back what the last import changed; returns the extension theme to show again. */
    undo(): Promise<{ source: string; extTheme: string | null } | null>;
  };
  /** 4.4a: external agents over ACP (Claude Code, Codex, Gemini CLI, Junie, OpenCode…). */
  acp: {
    /** The agents that can be started, each with whether its program is on this PC. */
    agents(): Promise<AcpAgentView[]>;
    /** This window's sessions. */
    list(): Promise<AcpSessionView[]>;
    /** Starts an agent in the window's folder; the first message is optional. */
    start(agentId: string, prompt?: string): Promise<string>;
    prompt(id: string, text: string): Promise<void>;
    /** "Detener": session/cancel. */
    cancel(id: string): Promise<void>;
    /** One of the agent's options for a waiting permission. */
    answer(id: string, toolCallId: string, optionId: string): Promise<void>;
    setMode(id: string, modeId: string): Promise<void>;
    authenticate(id: string, methodId: string): Promise<void>;
    /** "Deshacer": a file back to how it was before the agent changed it. */
    revert(id: string, path: string): Promise<void>;
    /** Ends the session (and the agent's process). */
    close(id: string): Promise<void>;
  };
  workspace: {
    current(): Promise<WorkspaceInfo | null>;
    openDialog(): Promise<WorkspaceInfo | null>;
    /** Opens a folder dropped onto the window (a dropped file opens its parent folder). */
    openPath(path: string): Promise<{ workspace: WorkspaceInfo; file: string | null } | null>;
    close(): Promise<void>;
    recent(): Promise<{ path: string; name: string }[]>;
    /** Asks for a folder for one chat (the window's open folder does not change). */
    pickChatFolder(): Promise<{ path: string; name: string } | null>;
    /** 0B.5: asks for a .code-workspace file and opens its folders. */
    openWorkspace(): Promise<WorkspaceInfo | null>;
    /**
     * 0B.5: adds a folder to the window (multi-root). Without a path, asks for it. The list
     * is kept: in the .code-workspace when there is one, else for this first folder.
     */
    addFolder(path?: string): Promise<WorkspaceInfo | null>;
    /** 0B.5: takes an added folder out of the window (by its name). */
    removeFolder(name: string): Promise<WorkspaceInfo | null>;
    /** 0B.5: saves the window's folders as a .code-workspace (asks where without a path). */
    saveWorkspaceAs(path?: string): Promise<WorkspaceInfo | null>;
    readDir(path: string): Promise<DirEntry[]>;
    readFile(path: string): Promise<FileContent>;
    downloadFile(path: string): Promise<string | null>;
    readBytes(path: string, offset: number, length: number): Promise<FileBytes>;
    writeFile(path: string, content: string): Promise<void>;
    /** Writes binary content (the image editor saving a picture). */
    writeBytes(path: string, bytes: Uint8Array): Promise<void>;
    createFile(path: string): Promise<void>;
    createDir(path: string): Promise<void>;
    rename(from: string, to: string): Promise<void>;
    trash(path: string): Promise<void>;
    /** Shows a file or folder of the project in the system file manager. */
    reveal(path: string): Promise<void>;
    listFiles(): Promise<string[]>;
    search(query: string, regex: boolean, caseSensitive: boolean): Promise<SearchHit[]>;
    searchPaths(query: string, regex: boolean, caseSensitive: boolean): Promise<string[]>;
  };
  ai: {
    /** "Tarea web": opens the folder of screenshots and results (made if missing). */
    openWebTaskResults(): Promise<void>;
    providers(): Promise<ProviderView[]>;
    saveProvider(
      id: string,
      key: string | null,
      params: Record<string, string>,
    ): Promise<{ ok: boolean; error?: string; store?: string; models?: number }>;
    removeProvider(id: string): Promise<void>;
    /** Adds (or replaces, same id) a user-defined provider; returns its id. */
    addCustomProvider(spec: CustomProviderSpec, id?: string): Promise<string>;
    /** Deletes a user-defined provider, its key and its settings. */
    deleteCustomProvider(id: string): Promise<void>;
    models(refresh: boolean): Promise<{
      models: ModelInfo[];
      errors: { provider: string; error: string }[];
      /** Local runtimes found running (auto-connected). */
      detected: string[];
    }>;
    setRole(role: AiRole, ref: string | null): Promise<void>;
    conversations(query: string, onlyProject: boolean): Promise<ConversationView[]>;
    /** Saved conversations of one folder, newest first. */
    projectConversations(folder: string): Promise<ConversationView[]>;
    /** Logo of a folder for the side chat list (data URL): its own or the project's icon. */
    folderLogo(folder: string): Promise<string | null>;
    /** Asks for a picture and makes it the folder's logo; null when cancelled. */
    pickFolderLogo(folder: string): Promise<string | null>;
    /** Removes the folder's own logo; returns what shows now (the project's icon or null). */
    clearFolderLogo(folder: string): Promise<string | null>;
    conversation(
      id: string,
    ): Promise<{ conversation: ConversationView; messages: SavedMessageView[] } | null>;
    renameConversation(id: string, title: string): Promise<void>;
    /** Moves a saved conversation to another folder (project). */
    moveConversation(id: string, folder: string): Promise<void>;
    deleteConversation(id: string): Promise<void>;
    /** Asks where to save and writes the conversation as Markdown. Returns the path or null. */
    exportConversation(id: string): Promise<string | null>;
    usage(): Promise<UsageReport>;
    /** Monthly/daily USD budget for a provider; null removes it. */
    setBudget(provider: string, budget: { daily?: number; monthly?: number } | null): Promise<void>;
    settings(): Promise<Settings>;
    setDefaultModel(ref: string): Promise<void>;
    setLocalOnly(on: boolean): Promise<void>;
    setTheme(theme: ThemeId): Promise<void>;
    /** Inline completion (ghost text) at the cursor; '' when there is nothing to suggest. */
    complete(requestId: string, req: CompletionRequestView): Promise<string>;
    /** Predicts the next edit near the cursor (null = no suggestion). */
    nextEdit(requestId: string, req: NextEditRequestView): Promise<NextEditResultView>;
    /** Fase 8: what the user did with a suggestion (feeds the acceptance metric). */
    suggestionOutcome(
      kind: 'inline' | 'nextEdit',
      outcome: 'accepted' | 'dismissed',
      count: number,
    ): Promise<void>;
    /** Acceptance rate and latency (p50 / p90) per suggestion kind and model. */
    suggestionStats(): Promise<SuggestionStatsRow[]>;
    suggestionStatsClear(): Promise<void>;
    /** Fase 8: content of an @git / @web mention ("@git:HEAD~1", "@web:https://…"). */
    mention(kind: 'git' | 'web', arg: string | null): Promise<string>;
    /** Commit message for the staged changes (or all changes when nothing is staged). */
    commitMessage(): Promise<string>;
    /** Rewrites a prompt so the AI understands it better (the user reviews it before sending). */
    improvePrompt(prompt: string, model?: string): Promise<string>;
    translateInterface(
      requestId: string,
      language: string,
      strings: Record<string, string>,
      model?: string,
    ): Promise<string>;
    /** Fase 1.5a: the latest choices of the "Auto" model with their reasons, newest first. */
    autoLog(limit?: number): Promise<AutoLogView[]>;
    /** Fase 1.5b: the rules of "Auto" (complete) and the built-in defaults. */
    autoRules(): Promise<{ rules: AutoRulesView; defaults: AutoRulesView }>;
    /** Saves the rules of "Auto" (null = back to the defaults); returns them complete. */
    setAutoRules(rules: AutoRulesView | null): Promise<AutoRulesView>;
    /** What "Auto" would pick for this request now (with `rules`: unsaved rules). Not logged. */
    autoPreview(
      text: string,
      opts?: { images?: number; agent?: boolean },
      rules?: AutoRulesView,
    ): Promise<AutoPreviewView>;
    /** "Compactar chat": one summary of the conversation, without repetitions, for the AI to read. */
    compactChat(
      messages: { role: 'user' | 'assistant'; content: string }[],
      model?: string,
    ): Promise<string>;
    /** Project rules file in use (.zinarix/rules.md, AGENTS.md…) or null. */
    rulesFile(folder?: string): Promise<string | null>;
    /** Project rules that would enter a message with this context ("file:path" sources). */
    activeRules(sources: string[], prompt?: string, folder?: string): Promise<ActiveRulesView>;
    /** Subagents, skills, "/" commands and hooks of the project and the user. */
    agentKit(folder?: string): Promise<AgentKitView>;
    /** New subagent / skill / command file from a template; returns its project path. */
    createKitFile(
      kind: 'agent' | 'skill' | 'command',
      name: string,
      folder?: string,
    ): Promise<string>;
    /** Forget the agent's model-side transcript (regenerate / edit a message); keeps undo data. */
    /** Drops the AI's own transcript (rebuilt from the history the UI sends). afterRun: when the
     * conversation is working, it is dropped when that answer ends instead of skipped. */
    resetContext(conversationId: string, afterRun?: boolean): Promise<void>;
    chat(requestId: string, req: ChatRequestView): Promise<void>;
    updateChatModel(requestId: string, settings: ChatModelSettings): Promise<void>;
    edit(requestId: string, req: EditRequestView): Promise<void>;
    abort(requestId: string): Promise<void>;
    toolDecision(requestId: string, toolCallId: string, decision: ToolDecision): Promise<void>;
    /** The user's answer to an ask_user question (Fase 3); null = skipped. */
    answerQuestion(requestId: string, toolCallId: string, answer: string[] | null): Promise<void>;
    /** Undo every file change the agent made in a conversation. Returns restored paths. */
    revert(conversationId: string, folder?: string): Promise<string[]>;
    /** "Volver aquí": undo the file changes of these exchanges (request ids) and later ones. */
    rewind(conversationId: string, turns: string[], folder?: string): Promise<string[]>;
    /** What `rewind` would write back, without doing it. */
    rewindPreview(
      conversationId: string,
      turns: string[],
      folder?: string,
    ): Promise<RewindFileView[]>;
    /** Drops the saved conversation from its n-th user message (0-based) on. */
    rewindConversation(conversationId: string, userIndex: number): Promise<number>;
    /** Files one exchange changed: content before it and now (null = missing). */
    turnDiff(conversationId: string, turn: string, folder?: string): Promise<TurnDiffFileView[]>;
    /**
     * Put back the rejected blocks (hunk numbers) of that exchange in one file, keeping later
     * changes. Returns the new content (null = it deleted a file the exchange created).
     */
    applyReview(
      conversationId: string,
      turn: string,
      path: string,
      rejected: number[],
      folder?: string,
    ): Promise<string | null>;
  };
  git: {
    status(): Promise<GitStatusView>;
    init(): Promise<void>;
    stage(paths: string[]): Promise<void>;
    unstage(paths: string[]): Promise<void>;
    /** Discards changes; untracked files go to the trash. */
    discard(paths: string[]): Promise<void>;
    diff(path: string, staged: boolean): Promise<{ before: string; after: string }>;
    commit(message: string, amend: boolean): Promise<void>;
    log(): Promise<GitCommitView[]>;
    show(hash: string): Promise<string>;
    branches(): Promise<GitBranchView[]>;
    checkout(name: string, create: boolean): Promise<void>;
    deleteBranch(name: string, force: boolean): Promise<void>;
    sync(op: 'pull' | 'push' | 'fetch'): Promise<string>;
    /** push (optional message) / pop · apply · drop (optional ref, default the latest). */
    stash(op: 'push' | 'pop' | 'apply' | 'drop', arg?: string): Promise<void>;
    stashList(): Promise<GitStashView[]>;
    addRemote(url: string): Promise<void>;
    /** Undoes the last commit and keeps its changes staged (reset --soft). */
    undoCommit(): Promise<void>;
    /** New commit that reverts the given one. */
    revert(hash: string): Promise<void>;
    /** Merges a branch into the current one. */
    merge(name: string): Promise<void>;
  };
  github: {
    status(): Promise<GitHubStatus>;
    repos(): Promise<GitHubRepoView[]>;
    /** Asks for a parent folder, clones there and opens the clone. */
    clone(spec: string): Promise<WorkspaceInfo | null>;
    /** Creates the repository on GitHub from the open folder and pushes it. Returns its URL. */
    publish(name: string, visibility: 'private' | 'public', description: string): Promise<string>;
    /** Pull request of the current branch (null when there is none or gh is not signed in). */
    pr(): Promise<GitHubPrView | null>;
  };
  gcloud: {
    status(): Promise<GCloudStatus>;
    /** "Sign in with Google" in the browser with access to Google Cloud. */
    login(): Promise<GCloudStatus>;
    /** Turns on the APIs Varen uses that the project has off; returns the ones turned on. */
    prepare(project: string): Promise<string[]>;
    useAccount(id: string): Promise<GCloudStatus>;
    logout(id?: string): Promise<GCloudStatus>;
    projects(): Promise<GCloudProject[]>;
    /** Enabled APIs of a project, or every API Google offers (all = true). */
    services(project: string, all: boolean): Promise<GCloudService[]>;
    setService(project: string, service: string, enable: boolean): Promise<void>;
    datasets(project: string): Promise<GCloudDataset[]>;
    tables(project: string, dataset: string): Promise<GCloudTable[]>;
    query(project: string, sql: string): Promise<GCloudQueryResult>;
    buckets(project: string): Promise<GCloudBucket[]>;
    objects(bucket: string, prefix: string): Promise<GCloudObject[]>;
    sqlInstances(project: string): Promise<GCloudSqlInstance[]>;
    sqlPower(project: string, instance: string, on: boolean): Promise<void>;
    logs(project: string, filter: string): Promise<GCloudLogEntry[]>;
    /** Compute Engine, Cloud Run, Functions, GKE, Pub/Sub, Secret Manager, Firestore or IAM. */
    resources(project: string, kind: GCloudResourceKind): Promise<GCloudResource[]>;
    /** Starts or stops a Compute Engine VM. */
    vmPower(project: string, zone: string, name: string, on: boolean): Promise<void>;
  };
  vercel: {
    status(): Promise<VercelStatus>;
    /** Saves an access token (encrypted with the OS keychain) and returns the new status. */
    setToken(token: string): Promise<VercelStatus>;
    /** Switches to another connected account. */
    useAccount(id: string): Promise<VercelStatus>;
    /** Forgets one account (the active one when no id is given). */
    logout(id?: string): Promise<VercelStatus>;
    /** .vercel/project.json of the open folder (written by "vercel link"). */
    linked(): Promise<{ projectId: string; teamId: string | null } | null>;
    projects(teamId: string | null): Promise<VercelProjectView[]>;
    project(projectId: string, teamId: string | null): Promise<VercelProjectInfo>;
    deployments(projectId: string, teamId: string | null): Promise<VercelDeploymentView[]>;
    /** Build log text of a deployment. */
    logs(deploymentId: string, teamId: string | null): Promise<string>;
    cancel(deploymentId: string, teamId: string | null): Promise<void>;
    /** Redeploys a deployment (same source); returns the new deployment's URL. */
    redeploy(deploymentId: string, teamId: string | null, production: boolean): Promise<string>;
    /** Makes a deployment the production one (instant rollback). */
    promote(projectId: string, deploymentId: string, teamId: string | null): Promise<void>;
    removeDeployment(deploymentId: string, teamId: string | null): Promise<void>;
    /** Creates or replaces an environment variable for the given targets. */
    setEnv(
      projectId: string,
      teamId: string | null,
      key: string,
      value: string,
      targets: string[],
    ): Promise<void>;
    deleteEnv(projectId: string, teamId: string | null, envId: string): Promise<void>;
    addDomain(projectId: string, teamId: string | null, name: string): Promise<void>;
    removeDomain(projectId: string, teamId: string | null, name: string): Promise<void>;
    /** Checks the domain's DNS again; true when it is verified now. */
    verifyDomain(projectId: string, teamId: string | null, name: string): Promise<boolean>;
    settings(projectId: string, teamId: string | null): Promise<VercelSettings>;
    /** Changes build settings; an empty value goes back to the framework default. */
    updateSettings(
      projectId: string,
      teamId: string | null,
      patch: Partial<VercelSettings>,
    ): Promise<void>;
  };
  mail: {
    status(): Promise<MailStatus>;
    /** IMAP/SMTP servers of a known provider for this address (null when unknown). */
    preset(email: string): Promise<MailAccount | null>;
    /** Checks both servers, then saves the account (password in the OS keychain). */
    connect(account: MailAccount, password: string): Promise<MailStatus>;
    /** An OAuth client is set up for "Sign in with Google" (saved, or from the environment). */
    googleReady(): Promise<boolean>;
    /** Saves the user's Google OAuth client (Google Cloud → Credentials → Desktop app). */
    setGoogleClient(clientId: string, clientSecret: string): Promise<void>;
    /** Signs in with Google in the browser and connects that Gmail mailbox (no app password). */
    googleLogin(name?: string): Promise<MailStatus>;
    /** Switches the panel to another connected mailbox. */
    useAccount(email: string): Promise<MailStatus>;
    /** Forgets one mailbox (the active one when no address is given). */
    logout(email?: string): Promise<MailStatus>;
    folders(): Promise<MailFolderView[]>;
    /** Page 0 = newest messages; `query` searches sender, recipient and subject. */
    list(folder: string, page: number, query: string): Promise<MailListView>;
    /** Downloads the message and marks it read. */
    open(folder: string, uid: number): Promise<MailMessageView>;
    setFlag(folder: string, uid: number, flag: 'seen' | 'flagged', on: boolean): Promise<void>;
    trash(folder: string, uid: number): Promise<void>;
    /** Moves a message to the inbox, spam, trash or archive. */
    move(folder: string, uid: number, to: MailTarget): Promise<void>;
    send(draft: MailDraft): Promise<void>;
    /** Saves the draft in the Drafts folder (replacing `draftUid`); returns its new UID if known. */
    saveDraft(draft: MailDraft): Promise<number | null>;
    /** Deletes a saved draft for good. */
    deleteDraft(uid: number): Promise<void>;
    /** Asks where to save an attachment of the open message. Returns the path (null: cancelled). */
    saveAttachment(folder: string, uid: number, index: number): Promise<string | null>;
  };
  cloud: {
    status(): Promise<CloudSyncStatus>;
    /** Links a project of a connected Supabase account with the sync passphrase. */
    connect(account: string | null, ref: string, passphrase: string): Promise<CloudSyncStatus>;
    /** Unlinks this PC (nothing is deleted, here or in Supabase). */
    disconnect(): Promise<CloudSyncStatus>;
    syncNow(): Promise<CloudSyncStatus>;
  };
  supabase: {
    status(): Promise<SupabaseStatus>;
    /** Saves a personal access token (encrypted with the OS keychain). */
    setToken(token: string): Promise<SupabaseStatus>;
    /** Switches to another connected account. */
    useAccount(id: string): Promise<SupabaseStatus>;
    /** Forgets one account (the active one when no id is given). */
    logout(id?: string): Promise<SupabaseStatus>;
    /** Project ref of the open folder (supabase/.temp/project-ref, written by "supabase link"). */
    linked(): Promise<string | null>;
    projects(): Promise<SupabaseProjectView[]>;
    health(ref: string): Promise<SupabaseHealthView[]>;
    tables(ref: string): Promise<SupabaseTableView[]>;
    /** One page of 100 rows. */
    preview(ref: string, schema: string, table: string, page: number): Promise<SupabaseQueryResult>;
    /** Runs SQL on the project's database. */
    query(ref: string, sql: string): Promise<SupabaseQueryResult>;
    functions(ref: string): Promise<SupabaseFunctionView[]>;
    buckets(ref: string): Promise<SupabaseBucketView[]>;
    restore(ref: string): Promise<void>;
    pause(ref: string): Promise<void>;
    columns(ref: string, schema: string, table: string): Promise<SupabaseColumnView[]>;
    setRls(ref: string, schema: string, table: string, on: boolean): Promise<void>;
    users(ref: string): Promise<SupabaseUserView[]>;
    userCount(ref: string): Promise<number>;
    migrations(ref: string): Promise<SupabaseMigrationView[]>;
    /** Files of a storage bucket. */
    files(ref: string, bucket: string): Promise<SupabaseQueryResult>;
    apiInfo(ref: string): Promise<SupabaseApiInfo>;
    deleteFunction(ref: string, slug: string): Promise<void>;
    deleteUser(ref: string, id: string): Promise<void>;
    /** Names of the Edge Function secrets. */
    secrets(ref: string): Promise<string[]>;
    setSecret(ref: string, name: string, value: string): Promise<void>;
    deleteSecret(ref: string, name: string): Promise<void>;
    authConfig(ref: string): Promise<SupabaseAuthConfig>;
    setAuthConfig(ref: string, config: SupabaseAuthConfig): Promise<void>;
    backups(ref: string): Promise<SupabaseBackupsView>;
    emailConfig(ref: string): Promise<SupabaseEmailConfig>;
    /** null switches back to Supabase's built-in mailer. */
    setSmtp(ref: string, smtp: SupabaseSmtpConfig | null, rateLimit: number | null): Promise<void>;
    setEmailTemplate(
      ref: string,
      kind: SupabaseEmailKind,
      subject: string,
      content: string,
    ): Promise<void>;
    /** Sends an auth email (invite, magic link, password reset) to an address. */
    sendEmail(
      ref: string,
      kind: 'invite' | 'magiclink' | 'recovery',
      email: string,
      redirectTo: string,
    ): Promise<void>;
  };
  security: {
    /**
     * nmap-style scan. `authorized` (a public target is yours or you have written
     * permission) is set by the user in the scanner UI, never by the AI.
     */
    scan(
      requestId: string,
      opts: { target: string; ports?: string; serviceDetection?: boolean; authorized?: boolean },
    ): Promise<ScanResultView>;
    scanAbort(requestId: string): Promise<void>;
    /** Saves a Markdown report through a native dialog; returns the path or null. */
    saveReport(markdown: string): Promise<string | null>;
    /** Runs one analysis and returns structured findings for the security section. */
    run(
      requestId: string,
      opts: { kind: SecKind; checks?: string[]; url?: string; path?: string; expected?: string },
    ): Promise<SecReportView>;
  };
  browser: {
    /** Screen area (CSS px, window coordinates) where the page is drawn; null hides it. */
    setBounds(rect: { x: number; y: number; width: number; height: number } | null): Promise<void>;
    /**
     * The user's own navigation, on the tab they were looking at (null: the visible one).
     * An address typed while an AI's tab is shown opens in a tab of the user's own.
     */
    navigate(url: string, tabId: string | null): Promise<BrowserStateView>;
    back(tabId: string | null): Promise<void>;
    forward(tabId: string | null): Promise<void>;
    reload(tabId: string | null): Promise<void>;
    stop(tabId: string | null): Promise<void>;
    /** Opens the tab's page (or the one that failed to load) in the system browser. */
    openExternal(tabId: string | null): Promise<void>;
    /** History of the user's own tabs, newest first; query filters by title or address. */
    history(query: string, limit?: number): Promise<BrowserHistoryView>;
    /** Address bar suggestions from the bookmarks and the history. */
    suggest(query: string): Promise<BrowserHistoryView>;
    /** Removes one address from the history, or all of it (url null). */
    forget(url: string | null): Promise<void>;
    bookmarks(): Promise<BrowserHistoryView>;
    /** Adds the page to the bookmarks or removes it; returns whether it is bookmarked now. */
    toggleBookmark(url: string, title: string): Promise<boolean>;
    /** Leaves the current page and shows the start page. */
    home(tabId: string | null): Promise<void>;
    state(): Promise<BrowserStateView>;
    /** Open tabs (one per AI conversation that used the browser, plus the user's). */
    tabs(): Promise<BrowserTabsView>;
    selectTab(id: string): Promise<void>;
    closeTab(id: string): Promise<void>;
    newTab(): Promise<void>;
    /** Cookies the browser keeps and the last import (null: never imported). */
    cookieInfo(): Promise<BrowserCookieInfo>;
    /** Asks for a cookie export (JSON or cookies.txt) and loads it; null if cancelled. */
    importCookies(): Promise<BrowserCookieImport | null>;
    /** Deletes every cookie of the built-in browser (signs out of every site). */
    clearCookies(): Promise<void>;
    /** Installed browsers whose cookies can be read straight (no export file). */
    browserSources(): Promise<BrowserSourceView[]>;
    /** Reads cookies straight from an installed browser (by id) and loads them. */
    importFromBrowser(id: string): Promise<BrowserDirectImport>;
  };
  terminal: {
    /**
     * Starts a shell. admin: an administrator shell (sudo; gsudo on Windows). profile: a
     * shell from profiles() (default: the first that starts). null: Windows without gsudo,
     * an elevated PowerShell window was opened instead.
     */
    create(
      cols: number,
      rows: number,
      admin?: boolean,
      profile?: string,
    ): Promise<{ id: number; name: string } | null>;
    /** Shells installed on this machine (PowerShell, cmd, Git Bash, WSL…), default first. */
    profiles(): Promise<{ id: string; name: string }[]>;
    write(id: number, data: string): Promise<void>;
    resize(id: number, cols: number, rows: number): Promise<void>;
    kill(id: number): Promise<void>;
  };
  /** The Watcher: an always-on reviewer that spends tokens only now and then. */
  /** 3.1a: dictation in the chat box (whisper.cpp here, or a connected provider). */
  dictation: {
    engines(): Promise<DictationEngine[]>;
    /** A 16 kHz mono WAV recorded in the renderer; `requestId` lets abort() stop it. */
    transcribe(
      requestId: string,
      wav: Uint8Array,
      opts?: {
        engine?: DictationEngineId | 'auto';
        lang?: string;
        /** 3.1b: the file being edited; its names lead the project hint. */
        path?: string;
        /** 3.1b: names near the cursor (the selection of Ctrl+K). */
        words?: string[];
        /** 3.1b: false = no project hint. */
        hints?: boolean;
      },
    ): Promise<DictationResult>;
    abort(requestId: string): Promise<void>;
  };
  /**
   * 3.2a: talking with the agent by voice. `key` names the chat; events come as
   * AppEvent 'voice' with the same key.
   */
  voice: {
    backends(): Promise<VoiceBackendInfo[]>;
    start(
      key: string,
      opts?: { lang?: 'es' | 'en'; backend?: VoiceBackendPref },
    ): Promise<{ backend: VoiceBackendId; label: string }>;
    /** 16 kHz mono PCM16 from the microphone; false = dropped (not listening). */
    audio(key: string, pcm: Uint8Array): Promise<boolean>;
    /** The answer finished playing. */
    played(key: string): Promise<void>;
    /** The chat's agent answered an 'ask'. */
    answer(key: string, id: string, text: string): Promise<void>;
    stop(key: string): Promise<void>;
    /** 3.2b: the agent's progress, said aloud while it works; false = not now. */
    narrate(key: string, text: string): Promise<boolean>;
    /** 3.2b: an approval asked aloud; `choices` are the card's (approvalChoices). */
    approval(
      key: string,
      id: string,
      question: string,
      choices: ('approve' | 'always' | 'deny')[],
    ): Promise<boolean>;
    /** 3.2b: the approval was answered on the screen, or went away. */
    approvalDone(key: string, id: string): Promise<void>;
  };
  /** 3.3: "Escuchar el resumen" of a chat, a background task or the day. */
  audioSummary: {
    /** The voices that may read it (the system one first) and what a summary costs in each. */
    voices(): Promise<{ localOnly: boolean; voices: AudioSummaryVoice[] }>;
    make(
      requestId: string,
      source: AudioSummarySource,
      voice?: AudioVoiceChoice,
    ): Promise<AudioSummaryResult>;
    abort(requestId: string): Promise<void>;
    /** Shows the audio file in the system's file manager. */
    reveal(path: string): Promise<void>;
  };
  /** 2.6: search in every past chat (words and meaning), with filters. */
  chatSearch: {
    search(req: HistorySearchRequest): Promise<HistorySearchResult>;
    /** Models and folders of the saved chats, and how much of the history has embeddings. */
    facets(): Promise<HistoryFacets>;
  };
  knowledge: {
    memories(): Promise<MemoryView[]>;
    /** Refused with "sensitive:<topic>" when it touches a topic that is never saved (2.4b). */
    addMemory(
      text: string,
      scope: 'global' | 'project',
      category?: MemoryCategory,
    ): Promise<MemoryView>;
    updateMemory(id: string, text: string): Promise<boolean>;
    removeMemory(id: string): Promise<boolean>;
    /** 2.4b: categories and topics that are never saved. */
    setMemoryCategory(id: string, category: MemoryCategory): Promise<boolean>;
    sensitive(): Promise<MemorySensitiveView>;
    setSensitive(settings: SensitiveSettings): Promise<MemorySensitiveView>;
    /** Deletes the saved memories that touch a topic that is never saved; how many. */
    forgetSensitive(): Promise<number>;
    /** 2.4a: memory tidy-up. */
    tidyState(): Promise<MemoryTidyState>;
    /** Looks now (rules, and a model: local or the cheapest connected). */
    tidyRun(): Promise<MemoryTidyState>;
    tidyApply(
      ids: string[],
      edits?: Record<string, string>,
    ): Promise<{ applied: number; skipped: number; removed: number; updated: number }>;
    tidyDismiss(ids: string[]): Promise<void>;
    tidyAuto(on: boolean): Promise<void>;
    docs(): Promise<DocSourceView[]>;
    addDocs(name: string, url: string): Promise<DocSourceView>;
    removeDocs(id: string): Promise<void>;
    reindexDocs(id: string): Promise<void>;
    /** Searches this window's project by meaning (embeddings, or BM25 without them). */
    search(
      query: string,
      limit?: number,
    ): Promise<{
      hits: KnowledgeHit[];
      semantic: boolean;
      files: number;
      chunks?: number;
      embedded?: number;
      ignored?: number;
    }>;
    /** Best passages of the indexed docs (one source by name, or all). */
    searchDocs(query: string, source?: string): Promise<KnowledgeHit[]>;
    embedModel(): Promise<string | null>;
    setEmbedModel(ref: string | null): Promise<void>;
    /** 2.1a: the project map of the open folder (null without one); summaries only on request. */
    projectMap(opts?: ProjectMapOptions): Promise<ProjectMap | null>;
    /**
     * 2.1b: creates or updates the project wiki (.zinarix/wiki, one page per module). Once it
     * exists it also updates in the background when the files change.
     */
    wiki(opts?: WikiOptions): Promise<WikiUpdateResult | null>;
    wikiStatus(): Promise<WikiStatus | null>;
    /**
     * 2.1c: content of an @mapa / @wiki mention ("@mapa", "@mapa:src/api", "@wiki",
     * "@wiki:src/api"). Throws when there is no folder, no wiki (bare @wiki) or no such module.
     */
    mention(kind: 'mapa' | 'wiki', arg: string | null): Promise<string>;
    /** 2.2b: answer to a 'diagram:render' event (the standalone SVG, or mermaid's error). */
    diagramDone(requestId: string, result: { svg: string } | { error: string }): Promise<void>;
    /** 2.3: the pages (URL and title) of one indexed documentation. */
    docsPages(source: string): Promise<{ url: string; title?: string }[]>;
  };
  /** 2.3: context collections of the open folder (.zinarix/collections/*.json). */
  collections: {
    list(): Promise<CollectionEntry[]>;
    /** Writes it (file named after its name); `previous` is the slug it had (rename). */
    save(c: ContextCollection, previous: string | null): Promise<CollectionEntry>;
    remove(slug: string): Promise<boolean>;
    /** Its size once put together (~tokens) and what would be left out by the limit. */
    preview(slug: string): Promise<{
      chars: number;
      tokens: number;
      included: number;
      omitted: { label: string; reason: string }[];
    }>;
    /**
     * Content of "@colección:x" (the question picks the docs passages of items without a page)
     * or of "@carpeta/" (arg = the folder). Throws when there is no such collection or folder.
     */
    mention(kind: 'coleccion' | 'carpeta', arg: string, question: string): Promise<string>;
  };
  watch: {
    status(): Promise<WatchStatus>;
    configure(patch: Partial<WatchSettings>): Promise<WatchStatus>;
    /** Reviews this window's project now (even when nothing changed). */
    runNow(): Promise<WatchStatus>;
    /** Marks every report as seen (the badge goes away). */
    seen(): Promise<WatchStatus>;
    dismiss(id: string): Promise<WatchStatus>;
  };
  /** Debugger (DAP adapters, or Node's inspector). One session per window. */
  debug: {
    configs(file?: string): Promise<DebugConfigList>;
    /** config null = debug the given file with its default configuration. */
    start(
      config: DebugConfig | null,
      file: string | undefined,
      breakpoints: Record<string, Breakpoint[]>,
    ): Promise<void>;
    stop(): Promise<void>;
    restart(): Promise<void>;
    continue(): Promise<void>;
    pause(): Promise<void>;
    step(kind: 'over' | 'into' | 'out'): Promise<void>;
    scopes(frameId: number): Promise<DebugVariable[]>;
    variables(ref: number): Promise<DebugVariable[]>;
    evaluate(expression: string, frameId?: number): Promise<DebugVariable>;
    setBreakpoints(path: string, breakpoints: Breakpoint[]): Promise<void>;
    /** Debugs a test (or a describe / file) of the Test Explorer with its runner. */
    startTest(req: TestRunRequest, breakpoints: Record<string, Breakpoint[]>): Promise<void>;
  };
  /** Fase 2A (plan de funciones): Jupyter notebooks of the open folder (paths relative to it). */
  notebook: {
    /** Whether cells can run (Python with jupyter_server + ipykernel) and with which Python. */
    status(force?: boolean): Promise<{ status: JupyterStatus; python: string | null }>;
    /** Interpreters found (project venv, conda, PATH) and whether each one has Jupyter. */
    interpreters(): Promise<{ cmd: string; label: string; ok: boolean; version?: string }[]>;
    /** Runs notebooks with this interpreter (null = automatic); stops the running kernels. */
    usePython(cmd: string | null): Promise<void>;
    kernelspecs(): Promise<{ default: string; specs: KernelInfo[] }>;
    start(path: string, kernel: string | null): Promise<KernelInfo>;
    /** Queues a cell; outputs and the end arrive as `notebook` events. */
    execute(path: string, cellId: string, code: string): Promise<void>;
    interrupt(path: string): Promise<void>;
    restart(path: string): Promise<void>;
    shutdown(path: string): Promise<void>;
    /** Kernel completions at a cursor (UTF-16 offset) of a cell; null without a kernel. */
    complete(path: string, code: string, cursor: number): Promise<NbCompletions | null>;
    /** Signature and docstring of the name at a cursor (plain text); null when unknown. */
    inspect(path: string, code: string, cursor: number): Promise<string | null>;
    /** Variables of the notebook's Python kernel; null without a kernel (or not Python). */
    variables(path: string): Promise<NbVariable[] | null>;
    /** 0C.2: every ipywidgets model of the notebook's kernel (empty without a kernel). */
    widgets(path: string): Promise<WidgetSnapshot[]>;
    /** 0C.2: a widget view's comm_msg to the kernel; returns its msg_id. */
    commSend(
      path: string,
      commId: string,
      data: JsonObject,
      buffers: Uint8Array[],
    ): Promise<string>;
  };
  /** Fase 2B (plan de funciones): Docker through its CLI. */
  docker: {
    status(): Promise<DockerStatus>;
    startDesktop(): Promise<void>;
    containers(): Promise<DockerContainer[]>;
    images(): Promise<DockerImage[]>;
    volumes(): Promise<DockerVolume[]>;
    networks(): Promise<DockerNetwork[]>;
    action(action: DockerAction, target: string): Promise<string>;
    run(spec: DockerRunSpec): Promise<string>;
    /** Compose files of the open folder (relative paths). */
    composeFiles(): Promise<string[]>;
    compose(file: string, action: 'up' | 'down' | 'ps' | 'restart' | 'pull'): Promise<string>;
    /** Follows a container's log: lines arrive as `docker` events with this key. */
    followLogs(key: string, container: string): Promise<void>;
    stopLogs(key: string): Promise<void>;
    /** CPU / memory / network of the running containers (takes ~2 s). */
    stats(): Promise<DockerStats[]>;
    inspect(container: string): Promise<DockerDetails>;
    diskUsage(): Promise<DockerDiskRow[]>;
    /** Removes stopped containers, dangling images, the build cache or unused volumes. */
    prune(kind: DockerPrune): Promise<string>;
    /** Dockerfiles of the open folder (relative paths). */
    dockerfiles(): Promise<string[]>;
    /** Pull / build streamed as `docker` logs events with this key, then a job-end event. */
    startJob(key: string, job: DockerJob): Promise<void>;
  };
  /** Fase 5A (plan de funciones): Arduino / ESP32 / STM32 boards through PlatformIO Core. */
  pio: {
    status(force?: boolean): Promise<PioStatus>;
    projects(): Promise<PioProject[]>;
    devices(): Promise<PioDevice[]>;
    boards(query: string): Promise<PioBoard[]>;
    /** Build / upload / clean streamed as pio job-data events with this key, then job-end. */
    startJob(key: string, job: PioJob): Promise<void>;
    stopJob(key: string): Promise<void>;
    /** Result of the last job of this key (problems, memory), once it ended. */
    lastResult(key: string): Promise<PioResult | null>;
    createProject(name: string, board: string, framework: string): Promise<string>;
    serialOpen(port: string, baud: number): Promise<void>;
    espChatConnect(code?: string): Promise<void>;
    espChatSend(command: string): Promise<string>;
    serialClose(port: string): Promise<void>;
    serialWrite(port: string, data: string): Promise<void>;
    /** The open monitors with what they received so far. */
    serialState(): Promise<{ port: string; baud: number; text: string }[]>;
    serialClear(port: string): Promise<void>;
    /** The PlatformIO registry (needs internet). */
    searchLibraries(
      query: string,
      page: number,
    ): Promise<{ libraries: PioLibrary[]; total: number; pages: number }>;
    libraries(dir: string, env: string | null): Promise<PioInstalledLibs>;
    /** pio pkg install / uninstall -l (saves lib_deps in platformio.ini). */
    changeLibrary(dir: string, env: string | null, spec: string, remove: boolean): Promise<void>;
  };
  /** Fase 6 (plan de funciones): Godot, Unity / Unreal and web games. */
  games: {
    status(force?: boolean): Promise<GodotStatus>;
    scan(): Promise<GamesScan>;
    /** Asks the user for the Godot executable (null = cancelled). */
    pickExecutable(): Promise<GodotStatus | null>;
    forgetExecutable(): Promise<GodotStatus>;
    openEditor(dir: string, file?: string): Promise<void>;
    /** Runs the game in its window; output as games run-data events with this key, then run-end. */
    run(
      key: string,
      dir: string,
      opts: { scene: string | null; debugCollisions?: boolean; debugNavigation?: boolean },
    ): Promise<void>;
    stop(key: string): Promise<boolean>;
    check(
      dir: string,
    ): Promise<{ checked: number; problems: (GodotProblem & { count: number })[] }>;
    /** A frame of the game at a second of play (movie writer), as a data: URL. */
    frame(
      dir: string,
      scene: string | null,
      at: number,
    ): Promise<{
      image: string | null;
      problems: (GodotProblem & { count: number })[];
      output: string;
    }>;
    export(
      dir: string,
      preset: string,
      debug: boolean,
    ): Promise<{
      ok: boolean;
      path: string;
      output: string;
      problems: (GodotProblem & { count: number })[];
    }>;
    /** New project from a template in a new folder; returns the files (relative). */
    create(folder: string, template: GameTemplate, name: string): Promise<string[]>;
    /** http://127.0.0.1 address of a web game file of the open folder. */
    webUrl(rel: string): Promise<string>;
    openOther(kind: 'unity' | 'unreal', dir: string, file?: string): Promise<string>;
    /** Unity editors and Unreal engines installed. */
    engineStatus(): Promise<EngineStatus>;
    /** Lets the user choose Unity.exe / the Unreal folder; null when cancelled. */
    pickEngine(kind: 'unity' | 'unreal'): Promise<EngineStatus | null>;
    forgetEngine(kind: 'unity' | 'unreal'): Promise<EngineStatus>;
    /**
     * Check (compile) or build a Unity / Unreal project with the engine's command line; the
     * log streams as games run-data events with this key, then run-end.
     */
    engineBuild(
      key: string,
      kind: 'unity' | 'unreal',
      dir: string,
      opts: EngineBuildOptions,
    ): Promise<EngineBuildResult>;
    engineStop(key: string): Promise<boolean>;
  };
  /** Fase 1B (plan de funciones): remove the background of a picture on this PC. */
  bg: {
    status(): Promise<BgStatusView>;
    /** Starts downloading a model (progress arrives as bg:progress events). */
    download(id: BgModelId): Promise<void>;
    cancelDownload(id: BgModelId): Promise<void>;
    /** Runs a model on its prepared input (shared/bgRemove modelInput); returns its side × side output. */
    infer(id: BgModelId, input: Float32Array): Promise<Float32Array>;
  };
  /** Fase 7 (plan de funciones): CAD with OpenSCAD (code -> 3D model) and 3D printing. */
  cad: {
    engines(refresh?: boolean): Promise<CadEnginesView>;
    /** Asks the user for the OpenSCAD program (null = cancelled or not OpenSCAD). */
    pickNative(): Promise<CadEnginesView | null>;
    /** Asks for the Python that has CadQuery (null = cancelled or it has no CadQuery). */
    pickPython(): Promise<CadEnginesView | null>;
    /** Renders the editor's text of a .scad to a binary STL; a new render with the same key cancels the last one. */
    render(
      key: string,
      path: string,
      code: string,
      values: Record<string, unknown>,
    ): Promise<CadRenderView>;
    cancel(key: string): Promise<void>;
    /** Save dialog, then writes the model in that format (null = cancelled). */
    export(
      path: string,
      code: string,
      values: Record<string, unknown>,
      format: CadFormat | 'step',
    ): Promise<{ path: string; size: number } | null>;
    /** New .scad of the open folder from a template; returns its path (relative, like tabs). */
    create(template: string, name: string): Promise<string>;
    /** Bytes of a mesh file of the open folder, for the model viewer (at most 300 MB). */
    readMesh(path: string): Promise<Uint8Array>;
  };
  /** SketchUp (.skp): status, the Varen extension, thumbnails and running validated ops. */
  sketchup: {
    status(): Promise<SketchupStatusView>;
    /** Asks for SketchUp.exe / SketchUp.app (null = cancelled or not SketchUp). */
    pick(): Promise<SketchupStatusView | null>;
    /** Copies the Varen extension to SketchUp's Plugins folder. */
    install(): Promise<SketchupStatusView>;
    /** Version and embedded preview of a .skp of the open folder (no SketchUp needed). */
    inspect(path: string): Promise<SkpInfoView>;
    /** Opens a .skp of the open folder in SketchUp. */
    open(path: string): Promise<void>;
    /** Runs ops (validated like sketchup_model) on a .skp, or on the model open in SketchUp (null). */
    run(
      path: string | null,
      ops: Record<string, unknown>[],
      opts: { units?: SketchupUnits; save?: boolean; shot?: boolean },
    ): Promise<SketchupRunView>;
    /** Bytes of an .stl/.obj/.dae of the open folder, for the preview. */
    readExport(path: string): Promise<Uint8Array>;
  };
  /** Fase 7 (mejora): slicing to G-code with PrusaSlicer, and the network 3D printers. */
  print: {
    slicer(refresh?: boolean): Promise<SlicerView>;
    /** Asks for the PrusaSlicer / SuperSlicer program (null = cancelled or not a slicer). */
    pickSlicer(): Promise<SlicerView | null>;
    /** Asks for the user's PrusaSlicer profile (.ini); clear = stop using it. null = cancelled. */
    pickProfile(clear: boolean): Promise<SlicerView | null>;
    /** Slices a model of the open folder (a .scad with the editor's code and values) to a .gcode next to it. */
    slice(
      key: string,
      path: string,
      code: string | null,
      values: Record<string, unknown>,
      settings: Partial<SliceSettings>,
    ): Promise<SliceView>;
    cancel(key: string): Promise<void>;
    /** Opens a model in a desktop slicer (OrcaSlicer, Bambu Studio, Cura, PrusaSlicer). */
    openIn(app: string, path: string): Promise<void>;
  };
  printers: {
    list(): Promise<(PrinterConfig & { hasKey: boolean })[]>;
    /** Adds or edits; key undefined keeps the saved one, '' removes it. */
    save(p: {
      id?: string;
      name: string;
      kind: PrinterKind;
      url: string;
      key?: string;
    }): Promise<PrinterConfig>;
    remove(id: string): Promise<void>;
    /** Checks the address and key; returns the version the printer reports. */
    test(p: {
      id?: string;
      name: string;
      kind: PrinterKind;
      url: string;
      key?: string;
    }): Promise<string>;
    status(id: string): Promise<PrinterStatus>;
    /** Uploads a .gcode of the open folder; start prints it. Returns the name on the printer. */
    send(id: string, path: string, start: boolean): Promise<string>;
    control(id: string, action: PrinterAction): Promise<void>;
  };
  /** Fase 5B (plan de funciones): Android phones / emulators and phone app projects. */
  mobile: {
    tools(force?: boolean): Promise<MobileTools>;
    devices(): Promise<MobileDevice[]>;
    avds(): Promise<string[]>;
    projects(): Promise<MobileProject[]>;
    startEmulator(avd: string): Promise<void>;
    /** The phone's screen in a scrcpy window. */
    mirror(serial: string): Promise<void>;
    /** PNG screenshot as a data: URL. */
    screenshot(serial: string): Promise<string>;
    /** Follows logcat: lines arrive as mobile logcat events with this key. */
    followLogcat(key: string, serial: string): Promise<void>;
    stopLogcat(key: string): Promise<void>;
    /** Terminal command that runs / builds a project of the open folder. */
    command(dir: string, action: MobileAction, serial: string | null): Promise<string>;
    /** A tap, long press, swipe, text or key (adb shell input). */
    input(serial: string, input: MobileInput): Promise<void>;
    /** Installed apps (third=true: only the ones the user installed). */
    packages(serial: string, third: boolean): Promise<string[]>;
    app(
      serial: string,
      pkg: string,
      action: 'launch' | 'stop' | 'clear' | 'uninstall',
    ): Promise<void>;
    /** .apk files of the open folder (relative paths, newest builds included). */
    apks(): Promise<string[]>;
    install(serial: string, apk: string): Promise<void>;
    /** adb connect (pairCode null) or adb pair (6-digit code); returns adb's answer. */
    connect(address: string, pairCode: string | null): Promise<string>;
    disconnect(address: string): Promise<void>;
  };
  /** Test Explorer: Vitest, Jest and Pytest. One run at a time per window. */
  tests: {
    discover(): Promise<TestDiscovery>;
    run(req: TestRunRequest): Promise<TestRunSummary>;
    cancel(): Promise<void>;
    /** Merged results of the last runs in this folder (null = never run); kept between sessions. */
    last(): Promise<TestRunSummary | null>;
    /** Forgets the saved results of this folder. */
    clear(): Promise<void>;
  };
  /** Extensions from Open VSX (themes, snippets, languages). */
  extensions: {
    search(query: string): Promise<ExtensionSearchItem[]>;
    icon(url: string): Promise<string | null>;
    install(namespace: string, name: string): Promise<InstalledExtension>;
    uninstall(id: string): Promise<void>;
    list(): Promise<InstalledExtension[]>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
  };
  app: {
    prefs(): Promise<Prefs>;
    setPrefs(patch: Partial<Prefs>): Promise<Prefs>;
    /** 0B.2: the preferences as the text of settings.json (every key, JSON). */
    settingsJson(): Promise<string>;
    /** 0B.2: JSON schema of settings.json (validation, hover and completion in Monaco). */
    settingsSchema(): Promise<Record<string, unknown>>;
    /**
     * 0B.2: applies an edited settings.json (comments allowed; a key left out goes back to
     * its default). Nothing changes when it does not validate.
     */
    setSettingsJson(
      text: string,
    ): Promise<{ ok: true; prefs: Prefs } | { ok: false; errors: string[] }>;
    /**
     * 0B.3: the text of keybindings.json (the user's shortcut rules with `when`), as saved,
     * comments included; '' when there is none yet (the renderer shows its starter text).
     */
    keybindingsJson(): Promise<string>;
    /**
     * 0B.3: saves keybindings.json (the renderer has checked the rules) and tells the other
     * windows. Refused when it is not JSON.
     */
    setKeybindingsJson(text: string): Promise<{ ok: true } | { ok: false; error: string }>;
    openExternal(url: string): Promise<void>;
    /**
     * Opens an http(s) link in the built-in browser (a tab of the user's own). A few sites
     * that refuse embedded browsers (Google sign-in, payments) open in the system browser.
     */
    openLink(url: string): Promise<void>;
    /** Closes this window (after the unsaved-changes check); the app quits with the last one. */
    quit(): Promise<void>;
    /** Closes this window like quit() and opens the app again once it has exited. */
    relaunch(): Promise<void>;
    /**
     * Opens the app when the user logs in (on) while a chat was left working, so a task cut by
     * a shutdown goes on by itself; off when nothing is pending.
     */
    resumeOnLogin(on: boolean): Promise<void>;
    /**
     * Conversations whose agent run the last shutdown cut (their progress is in the history
     * already). Told once: later calls get an empty list.
     */
    interruptedRuns(): Promise<string[]>;
    /**
     * Opens another Varen Studio window (its own folder, chats, browser and terminals).
     * false: the plan does not include more windows (Pro).
     */
    newWindow(): Promise<boolean>;
    /** Restarts into the update already downloaded (see the 'update' event). */
    installUpdate(): Promise<void>;
    /** Writes an error of the interface to the app's log file (redacted there). */
    logError(scope: string, text: string): Promise<void>;
    /**
     * Saves a diagnostic report (versions and the end of the log) where the user chooses.
     * Returns the path, or null when cancelled.
     */
    exportDiagnostics(): Promise<string | null>;
    /** What this build is: version, commit, runtime versions and system. */
    about(): Promise<AboutInfo>;
    /**
     * Rediseño F7.2.1: looks for a newer version now. true: there is one (it also comes as the
     * 'update' event, which says whether it is downloading or ready).
     */
    checkUpdates(): Promise<boolean>;
    /**
     * Settings → Respaldo: saves chats, settings, accounts and keys in one file encrypted with
     * `passphrase`, where the user chooses. null when cancelled.
     */
    exportBackup(passphrase: string): Promise<{ path: string; summary: BackupSummary } | null>;
    /**
     * Restores a backup the user picks: keys go back now, the rest at the next start (the
     * caller restarts the app). null when cancelled; throws on a wrong passphrase.
     */
    importBackup(passphrase: string): Promise<BackupSummary | null>;
    /** Settings → App predeterminada: what the system knows about Varen as default app. */
    defaultApps(): Promise<DefaultAppsStatus>;
    /**
     * Offers Varen for a kind of file or link (or the explorer menu) and opens the system's
     * page to choose it.
     * Returns what the user still has to do there (null when nothing).
     */
    setDefaultApp(part: DefaultAppPart): Promise<string | null>;
    /** Takes the registration back. */
    removeDefaultApp(): Promise<void>;
    /** Absolute path of a File from a drag-and-drop event (Electron webUtils). */
    pathForFile(file: File): string;
    platform: string;
    /**
     * Fase 18: colors of the theme's bar for the system's − □ × buttons; main also sets
     * Mica / vibrancy (or takes it off: setting, high contrast) and says what it applied.
     */
    chrome(colors: { bg: string; fg: string; dark: boolean }): Promise<ChromeState>;
    /** Labels of the app menu (Archivo, Editar…), drawn in our title bar. */
    menuBar(): Promise<string[]>;
    /** Opens one menu of the app menu below its label (x, y in CSS pixels of the page). */
    popupMenu(index: number, x: number, y: number): Promise<void>;
  };
  phone: {
    status(): Promise<PhoneStatus>;
    /** Starts the phone remote for this window (the phone controls its chats). */
    start(): Promise<PhoneStatus>;
    stop(): Promise<PhoneStatus>;
    /** Turns access from anywhere on or off (the remote must be running). */
    remote(on: boolean): Promise<PhoneStatus>;
    /** Turns the remote on again if it was on when Varen closed (same link, same phones). */
    resume(): Promise<PhoneStatus>;
    /** Unpairs one phone, or all of them (null; also changes the link from anywhere). */
    forget(id: string | null): Promise<PhoneStatus>;
    /** The user's own Cloudflare tunnel for a link that never changes (null = random one). */
    fixed(tunnel: { host: string; token: string } | null): Promise<PhoneStatus>;
    /** What the phones may use besides the chats (files, terminal, git). */
    allow(allow: PhoneAllow): Promise<PhoneStatus>;
    /** Lets a browser on the same network use plain http (not recommended; D1 transition). */
    lanBrowser(on: boolean): Promise<PhoneStatus>;
    /** New certificate for the server: every phone has to pair again. */
    regenerateCert(): Promise<PhoneStatus>;
    /** What the phone should show now (sent while the remote runs). */
    push(snapshot: PhoneSnapshot): Promise<void>;
    /** The Android app shipped with this Varen (null: this build has none). */
    appInfo(): Promise<{ version: string; bytes: number } | null>;
    /** Saves a copy of the Android app where the user picks (false: cancelled). */
    saveApp(): Promise<boolean>;
  };
  /** Settings → Integraciones: service keys (kept in the keychain) and CLI logins. */
  integrations: {
    status(): Promise<IntegrationStatus[]>;
    /** Saves the fields of a service; an empty secret field keeps the saved one. */
    set(id: IntegrationId, values: Record<string, string>): Promise<IntegrationStatus[]>;
    clear(id: IntegrationId): Promise<IntegrationStatus[]>;
    /** Google sign-in that only allows uploading videos to YouTube. */
    youtubeLogin(): Promise<IntegrationStatus[]>;
    /** Turns a service on or off (saved in the user's settings; the key stays). */
    setEnabled(id: IntegrationId, on: boolean): Promise<IntegrationStatus[]>;
    /** An on / off option of a service (e.g. Slack: notify when the agent finishes). */
    setOption(id: IntegrationId, key: string, on: boolean): Promise<IntegrationStatus[]>;
    /** "Probar conexión": one read-only call; the message never has a secret. */
    test(id: IntegrationId): Promise<{ ok: boolean; message: string }>;
    /** Google sign-in for Sheets (spreadsheets scope only). */
    sheetsLogin(): Promise<IntegrationStatus[]>;
    /** OAuth with PKCE (Mercado Libre): opens the sign-in page in the browser. */
    oauthStart(id: IntegrationId): Promise<void>;
    /** OAuth, second step: the address the service sent the user back to. */
    oauthFinish(id: IntegrationId, back: string): Promise<IntegrationStatus[]>;
  };
  bots: {
    status(): Promise<BotsStatus>;
    /** Saves the bot token and connects it (only while the phone remote runs). */
    connect(kind: BotKind, token: string): Promise<BotsStatus>;
    /** Disconnects the bot and forgets its token and linked chats. */
    disconnect(kind: BotKind): Promise<BotsStatus>;
  };
  whatsapp: {
    status(): Promise<WhatsAppStatus>;
    /** Where the page goes (CSS px of the window); null hides it. */
    setBounds(rect: { x: number; y: number; width: number; height: number } | null): Promise<void>;
    reload(): Promise<void>;
    control(on: boolean): Promise<WhatsAppStatus>;
    /** The chat open now is allowed to control Varen. */
    useCurrent(): Promise<WhatsAppStatus>;
    /** Whose messages of an allowed chat are orders. */
    who(id: string, who: WhatsAppWho): Promise<WhatsAppStatus>;
    /** The chat stops controlling Varen. */
    remove(id: string): Promise<WhatsAppStatus>;
    /** Writes a test message in an allowed chat (the first one when not given). */
    test(id?: string): Promise<WhatsAppStatus>;
    forget(): Promise<WhatsAppStatus>;
  };
  license: {
    status(): Promise<LicenseStatus>;
    /** A signed license key (ZX1.…). Throws with a readable reason. */
    activate(key: string): Promise<LicenseStatus>;
    remove(): Promise<LicenseStatus>;
    /** Owner only: the key desk (makes signed keys with the private key of this PC). */
    issuer(): Promise<IssuerStatus>;
    issue(req: IssueRequest): Promise<IssuerStatus>;
    markIssued(id: string, given: boolean, note: string): Promise<IssuerStatus>;
  };
  /** The Varen account (optional sign-in) and the owner's messages. */
  account: {
    status(): Promise<AccountStatus>;
    register(c: AccountCredentials): Promise<AccountStatus>;
    login(c: AccountCredentials): Promise<AccountStatus>;
    /** Reads the server again: messages, profile and the keys of the account. */
    sync(): Promise<AccountStatus>;
    logout(): Promise<AccountStatus>;
    password(current: string, password: string): Promise<AccountStatus>;
  };
  lsp: {
    open(path: string, language: string, text: string): Promise<LspStatus | null>;
    change(path: string, text: string): Promise<void>;
    save(path: string): Promise<void>;
    close(path: string): Promise<void>;
    request(path: string, method: string, params: unknown): Promise<unknown>;
    applyEditResult(id: number, applied: boolean): Promise<void>;
    statuses(): Promise<LspStatus[]>;
    restart(): Promise<void>;
  };
  video: {
    tools(): Promise<{ ffmpeg: boolean; version: string | null }>;
    /** File dialog for media to import (absolute paths). */
    pickMedia(): Promise<string[]>;
    probe(path: string): Promise<MediaItem & { url: string }>;
    /** Fase 12: file dialog for a .cube LUT (absolute path, null when canceled). */
    pickLut(): Promise<string | null>;
    /** The text of a .cube LUT (refused when it is not a valid 3D LUT). */
    readLut(path: string): Promise<string>;
    /** Absolute path of a file of the open folder (the explorer gives relative ones). */
    workspacePath(rel: string): Promise<string | null>;
    mediaUrl(path: string): Promise<string | null>;
    thumbnails(path: string, duration: number, count: number): Promise<string>;
    waveform(path: string): Promise<{ peaksPerSecond: number; peaks: number[] }>;
    /** Saves (asking where when there is no path or saveAs); null when canceled. */
    saveProject(
      project: VideoProject,
      path: string | null,
      saveAs: boolean,
    ): Promise<string | null>;
    /** Opens a .zvproj (asking which when no path); media paths come back absolute. */
    openProject(path: string | null): Promise<{ path: string; project: VideoProject } | null>;
    /** Crash recovery copy (null clears it). */
    autosave(project: VideoProject | null, path: string | null): Promise<void>;
    recover(): Promise<{ project: VideoProject; path: string | null; savedAt: number } | null>;
    /** Picks a new file for a missing media item. */
    relink(name: string): Promise<string | null>;
    exportPath(name: string): Promise<string | null>;
    /** `texts`: clip id → PNG data URL of each title, drawn at the export size. */
    export(
      project: VideoProject,
      options: ExportOptions,
      out: string,
      texts?: Record<string, string>,
    ): Promise<VideoJobView>;
    jobs(): Promise<VideoJobView[]>;
    cancel(id: string): Promise<void>;
    reveal(path: string): Promise<void>;
    cacheSize(): Promise<number>;
    clearCache(): Promise<void>;
    /** Fase 13: speech-to-text engines (whisper.cpp here, or a connected provider). */
    sttEngines(): Promise<SttEngineView[]>;
    /** Transcribes a media file with word times; `requestId` lets sttAbort() stop it. */
    transcribe(
      requestId: string,
      path: string,
      engine: SttEngineId,
      duration: number,
      lang?: string,
    ): Promise<Transcript>;
    sttAbort(requestId: string): Promise<void>;
    /** Silent ranges of a file's audio, in seconds of the file. */
    silences(
      path: string,
      duration: number,
      noiseDb: number,
      minDur: number,
    ): Promise<[number, number][]>;
    /** Where new scenes start, in seconds of the file. */
    scenes(path: string, duration: number, threshold: number): Promise<number[]>;
    /** Save dialog for an .srt / .vtt; returns the path (null when canceled). */
    saveCaptions(name: string, text: string, ext: 'srt' | 'vtt'): Promise<string | null>;
    /** Fase 13B: answer to a 'video:agent' event. */
    agentDone(requestId: string, r: VideoAgentResult): Promise<void>;
    /** Transitions shared in the Varen Studio repository (community/transitions). */
    communityTransitions(force: boolean): Promise<TransitionDef[]>;
    /** Fase 4A: screens and windows that can be recorded. */
    recSources(): Promise<CaptureSourceView[]>;
    /** The source the next getDisplayMedia() gets (audio: the computer's sound, Windows). */
    recSelect(id: string, audio: boolean): Promise<void>;
    /** Starts a recording file (open folder's media/recordings, else Videos). */
    recStart(kind: 'screen' | 'camera'): Promise<{ id: string; path: string }>;
    recChunk(id: string, bytes: Uint8Array): Promise<void>;
    /** Closes and remuxes the file; returns its path. */
    recFinish(id: string): Promise<string>;
    recAbort(id: string): Promise<void>;
    /** Recording on/off: the global stop shortcut (null when it could not be taken) and minimizing. */
    recMode(on: boolean, minimize: boolean): Promise<{ shortcut: string | null }>;
    /** Fase 4 (mejora): the cursor clock of a screen recording stops / goes on with it. */
    recPause(id: string, paused: boolean): Promise<void>;
    /** The cursor path saved next to a recording (`<file>.cursor.json`), or null. */
    cursorTrack(mediaPath: string): Promise<string | null>;
    /** Fase 4C: URL of a file's proxy when it already exists. */
    proxyUrl(path: string, height: number): Promise<string | null>;
    /** Makes (or reuses) a proxy; progress comes as 'video:proxy' events. Returns its URL. */
    proxy(
      path: string,
      opts: { duration: number; width: number; height: number; hasAudio: boolean; target: number },
    ): Promise<string>;
    /** Stops the proxy of a file (null: every one). */
    proxyCancel(path: string | null): Promise<void>;
  };
  /** Ayuda de Varen: the help assistant (a small local model that knows the app). */
  helper: {
    status(): Promise<HelperStatus>;
    /** Streams the answer as 'helper' events; `cloud` uses the selected cloud model instead. */
    ask(
      requestId: string,
      req: {
        question: string;
        history: { role: 'user' | 'assistant'; content: string }[];
        cloud?: boolean;
      },
    ): Promise<void>;
    /** Downloads the model in Ollama ('helper:pull' events); resolves when it ends. */
    pull(requestId: string, model: string): Promise<void>;
    abort(requestId: string): Promise<void>;
  };
  /** Fase 5: background tasks, each in a git worktree of its own. */
  /** Fase 6: AI code review of local changes, a branch or a pull request. */
  review: {
    run(requestId: string, req: ReviewRequestView): Promise<ReviewView>;
    abort(requestId: string): Promise<void>;
    /** Open pull requests of the folder's repository (through gh). */
    prs(): Promise<ReviewPrView[]>;
    /** How the chosen findings would be published (inline comments vs. the review body). */
    preview(reviewId: string, ids: string[]): Promise<ReviewPublishPreview>;
    /** Saved reviews of the folder, newest first. */
    history(): Promise<ReviewHistoryView[]>;
    get(reviewId: string): Promise<ReviewView>;
    delete(reviewId: string): Promise<void>;
    /** Marks findings "not a problem" in .zinarix/review-ignore.json; returns the updated review. */
    ignore(reviewId: string, ids: string[], reason?: string): Promise<ReviewView>;
    /** Posts the chosen findings as one review on the PR. Returns its URL. */
    publish(reviewId: string, ids: string[]): Promise<string>;
  };
  /** Fase 10: image, video and speech generation with the connected providers. */
  media: {
    models(): Promise<GenModelView[]>;
    estimate(req: GenRequest): Promise<GenEstimate>;
    /** Folder where generated files are saved (project media/generated or app data). */
    outDir(): Promise<string>;
    /** Progress arrives as 'media' events; resolves with the saved files. */
    generate(requestId: string, req: GenRequest): Promise<GenResult>;
    /**
     * Fase 1C: edit a picture with an image model that edits (PNG bytes from the image editor,
     * and the zone painted with the brush as a PNG mask: transparent = change it).
     */
    editImage(
      requestId: string,
      req: GenRequest,
      image: Uint8Array,
      mask?: Uint8Array,
    ): Promise<GenResult>;
    abort(requestId: string): Promise<void>;
  };
  /** Fase 4D (plan de funciones): talking avatars (drawn character here, HeyGen, D-ID). */
  avatar: {
    status(): Promise<AvatarStatus[]>;
    /** Saves (or with null, removes) the key of a service in the system keychain. */
    setKey(provider: 'heygen' | 'did', key: string | null): Promise<void>;
    /** Progress arrives as 'avatar' events; resolves with the saved MP4. */
    generate(requestId: string, req: AvatarRequest): Promise<AvatarResultView>;
    abort(requestId: string): Promise<void>;
  };
  /** Fase 1B (plan de funciones): the image editor's upscaler and cloud option. */
  photo: {
    upscaleStatus(): Promise<UpscaleStatus>;
    /** Downloads the upscale weights once (progress as photo:progress events without requestId). */
    upscaleDownload(): Promise<void>;
    cancelDownload(): Promise<void>;
    /**
     * Upscales a PNG (the editor's current picture) and saves it at `out` (a project path, PNG):
     * on this PC, or on Replicate with engine "cloud". Tiles arrive as photo:progress events.
     */
    upscale(
      requestId: string,
      png: Uint8Array,
      scale: UpscaleFactor,
      engine: 'local' | 'cloud',
      out: string,
      faces?: boolean,
    ): Promise<{ path: string; width: number; height: number }>;
    /** Replicate has a key in Varen. */
    cloudConnected(): Promise<boolean>;
    /** Removes the background on Replicate; returns the cut-out PNG (its alpha is the mask). */
    cloudCutout(requestId: string, png: Uint8Array): Promise<Uint8Array>;
    abort(requestId: string): Promise<void>;
  };
  /** Fase 14: 3D scenes rendered to video (viewer frames or Blender). */
  scene3d: {
    /** Blender found on this machine (null: not installed or older than 3.6) and the output folder. */
    info(
      refresh?: boolean,
    ): Promise<{ blender: { path: string; version: string } | null; outDir: string }>;
    /** File dialog for blender.exe (portable builds): null if cancelled, false if not Blender 3.6+. */
    pickBlender(): Promise<{ path: string; version: string } | null | false>;
    /** Opens Varen 3D Pro: Blender's window with the Varen template (needs Blender 4.2+). */
    openPro(lang: 'es' | 'en', look?: Pro3DLook): Promise<void>;
    /** Permanent bridge (Blender, web apps): on/off, its URL while open (null = closed). */
    bridge(): Promise<BridgeState>;
    /** Turns the permanent bridge on (opens now and with the app) or off. */
    setBridge(on: boolean): Promise<BridgeState>;
    /** Web origins allowed to use the bridge from a browser (invalid ones are dropped). */
    setBridgeOrigins(origins: string[]): Promise<BridgeState>;
    /** New bridge token: whoever had the old one (a web app, a Blender) loses access. */
    rotateBridgeToken(): Promise<BridgeState>;
    /** Starts encoding viewer frames; then frame() each RGBA frame and end(). */
    begin(o: {
      width: number;
      height: number;
      fps: number;
      format: Render3DFormat;
      name: string;
    }): Promise<{ id: string; path: string }>;
    frame(id: string, rgba: Uint8Array): Promise<void>;
    end(id: string): Promise<Render3DResult>;
    /** Stops a viewer encode or a Blender render (and deletes the half-written file). */
    cancel(id: string): Promise<void>;
    /** Renders with Blender; progress arrives as 'scene3d' events with the same id. */
    blender(
      id: string,
      scene: Scene3D,
      o: { engine: BlenderEngine; format: Render3DFormat; name: string; samples?: number },
    ): Promise<Render3DResult>;
    /** File dialog for a .glb/.gltf/.obj/.fbx; returns its path and a URL the viewer can load. */
    pickModel(): Promise<{ path: string; url: string } | null>;
    /** URL for a model a scene names (null when the file is gone or not a model). */
    modelUrl(path: string): Promise<string | null>;
    save(scene: Scene3D, path: string | null, saveAs: boolean): Promise<string | null>;
    open(): Promise<{ scene: Scene3D; path: string } | null>;
    /** Answer to a 'scene3d:agent' event. */
    /** Also answers a 'scene3d:edit' event (ok, content, summary). */
    agentDone(
      requestId: string,
      r: { path: string } | { error: string } | { ok: boolean; content: string; summary: string },
    ): Promise<void>;
  };
  /** Fase 14: 3D models generated from text or a picture (Replicate). */
  gen3d: {
    info(): Promise<{ connected: boolean; models: Gen3DModel[]; outDir: string }>;
    /** File dialog for the reference picture (PNG, JPEG, WebP). */
    pickImage(): Promise<string | null>;
    /** Progress arrives as 'gen3d' events; resolves with the saved model and its viewer URL. */
    generate(
      requestId: string,
      req: Gen3DRequest,
    ): Promise<{ path: string; url: string; warnings: string[]; ms: number }>;
    abort(requestId: string): Promise<void>;
  };
  /** Fase 9: model playground (one model or 2–4 side by side). */
  playground: {
    run(requestId: string, req: PlaygroundRunRequest): Promise<PlaygroundResult>;
    abort(requestId: string): Promise<void>;
    /** The same request as code for the model's provider (key read from its env var). */
    code(lang: CodeLang, req: PlaygroundRunRequest): Promise<string>;
    /** Catalog adapter of the model's provider (which attachments it takes). */
    adapter(model: string): Promise<string | null>;
    templates(): Promise<PromptTemplate[]>;
    /** New version of template `id`, or a new template named `name`. */
    saveTemplate(
      params: PlaygroundParams,
      opts: { id?: string; name?: string; model?: string; note?: string },
    ): Promise<PromptTemplate>;
    deleteTemplate(id: string): Promise<void>;
  };
  /** Fase 9: "describe your app" → a folder the agent fills, previewed and deployed. */
  build: {
    defaultParent(): Promise<string>;
    pickParent(): Promise<string | null>;
    create(parent: string, description: string): Promise<BuildView>;
    /** Build data of the window's open folder (null when it was not made with Build). */
    info(): Promise<BuildView | null>;
    recent(): Promise<BuildView[]>;
    /** Publishes the open folder to Vercel. */
    deploy(teamId: string | null, production: boolean): Promise<BuildDeployView>;
    deployState(id: string, teamId: string | null): Promise<string>;
  };
  /**
   * Fase 1.1b: the "Agentes" board, one source in main for chats, their subagents,
   * background tasks and automations of every window. Ids are card ids ("task:<id>"…).
   */
  agents: {
    /** The board now; `filter` limits it to a project, a window or some kinds. */
    list(filter?: BoardFilter): Promise<AgentsBoardSnapshot>;
    /** on: this window gets `agents` events (all cards, it filters them); returns the board. */
    subscribe(on: boolean): Promise<AgentsBoardSnapshot>;
    /** Tasks only. */
    pause(id: string): Promise<void>;
    resume(id: string): Promise<void>;
    /** Stops a task, an automation run, a chat's turn (a subagent stops its chat's turn). */
    stop(id: string): Promise<void>;
    /** Answers one pending approval of the card (ask_user questions are answered in chat).
     * 1.1d: "always" only where the approval offers it (approvalChoices). */
    approve(id: string, approvalId: string, decision: ToolDecision): Promise<void>;
    /** Fase 1.1d: approvals waiting on the whole board (the status bar counter). */
    pending(): Promise<number>;
    /**
     * Fase 1.2b: the user wrote "@agente texto" in the chat tab `tab` of this window: `text`
     * goes to the inbox of each agent in `to` (conversation ids) as the user's own message.
     */
    message(tab: string, to: string[], text: string): Promise<AgentMessageResult[]>;
    /** Takes a finished card off the board (it comes back if it works again). */
    dismiss(id: string): Promise<void>;
    /** A chat tab of this window was closed. */
    forgetChat(tab: string): Promise<void>;
    /** Fase 1.1c: brings the window of a chat card to the front and shows that chat tab. */
    focus(id: string): Promise<void>;
  };
  tasks: {
    status(): Promise<TasksStatusView>;
    /** Queues a task on the window's folder (or `folder`). */
    create(req: TaskCreateView): Promise<TaskView>;
    /** 1.3a "Resolver con varios modelos": the same task to 2–4 models, each in its worktree. */
    bestOfN(req: TaskBestOfView): Promise<TaskView[]>;
    /** 1.3b: the last judgement of a best-of-N group and the test command it would use. */
    judgeInfo(group: string): Promise<{ report: JudgeReportView | null; command: string | null }>;
    /** 1.3b: runs the tests in every worktree and asks the judge (progress: 'judge' events). */
    judge(group: string, opts: JudgeOptionsView): Promise<JudgeReportView>;
    judgeStop(group: string): Promise<void>;
    /** 1.3b: the judge's mix: the base run continues with its plan. Returns that run's id. */
    applyMix(group: string): Promise<string>;
    /** The repository's .zinarix/worktree-setup script, to show it before running it. */
    setupScript(folder?: string): Promise<string | null>;
    decide(id: string, toolCallId: string, decision: ToolDecision): Promise<void>;
    /** Answers a task's ask_user question (null = let the agent decide). */
    answer(id: string, toolCallId: string, answer: string[] | null): Promise<void>;
    pause(id: string): Promise<void>;
    cancel(id: string): Promise<void>;
    /** Interrupted / paused / failed: go on; done: a follow-up (`prompt`). */
    resume(id: string, prompt?: string): Promise<void>;
    merge(id: string): Promise<{ ok: true } | { ok: false; reason: string; files?: string[] }>;
    resolveWithAgent(id: string): Promise<void>;
    /** git push + gh pr create; returns the PR URL. */
    openPr(id: string): Promise<string>;
    keep(id: string): Promise<void>;
    discard(id: string): Promise<void>;
    clearClosed(): Promise<void>;
    openFolder(id: string): Promise<void>;
    /** A kept task gets its worktree back. */
    reopen(id: string): Promise<void>;
    /** Frees the worktrees of every idle task (work committed, branches kept); how many. */
    archiveIdle(): Promise<number>;
    /** Disk taken by the worktrees (cached a minute unless `fresh`). */
    usage(fresh?: boolean): Promise<TasksUsageView>;
    /** The task's terminal: its commands and their output (newest part). */
    output(id: string): Promise<string>;
    /** The task's unified diff against its base commit (uncommitted work included). */
    diff(id: string): Promise<string>;
  };
  /**
   * Developer mode (Fase 7 of the redesign). Every call rejects with "dev mode is off" unless
   * `prefs.devMode` is true in the main process.
   */
  dev: {
    /** The last `n` lines of the log (1–2000), redacted. */
    logTail(n: number): Promise<string[]>;
    /** Starts (true) or stops sending this window `dev:log` events. */
    logFollow(on: boolean): Promise<void>;
    /** Opens the folder of the log files in the system's file manager. */
    openLogFolder(): Promise<void>;
    metrics(): Promise<DevMetricsView>;
    /** Requests to AI providers kept in memory (newest last). */
    requests(): Promise<DevRequestView[]>;
    requestsClear(): Promise<void>;
    /** Opens DevTools of this window, detached. */
    openDevTools(): Promise<void>;
    /** Opens the app's data folder in the system's file manager (F7.4.7). */
    openDataFolder(): Promise<void>;
    reset(what: DevResetKind): Promise<void>;
    simulate(kind: DevSimulateKind): Promise<void>;
    exportBundle(opts: DevBundleOptions): Promise<DevBundleResult>;
    /**
     * A copy of `value` with every string (and key name) through the redactor of the main
     * process, which knows the keys of the vault (F7.4.10: the state inspector shows nothing
     * before this pass, since the renderer's redactor only knows the shapes of keys).
     */
    redact(value: unknown): Promise<unknown>;
  };
  on(listener: (ev: AppEvent) => void): () => void;
}

export interface VideoJobView {
  id: string;
  name: string;
  out: string;
  state: 'queued' | 'running' | 'done' | 'error' | 'canceled';
  progress: number;
  eta: number | null;
  error?: string;
  /** F6.4.2: the video is there, but an optional step failed (e.g. the subtitle stream). */
  warning?: string;
  /** F6.4.2: files written next to the video (captions, descriptions). */
  files?: string[];
}

export const CHANNELS = [
  'automations:status',
  'automations:createTask',
  'automations:updateTask',
  'automations:setEnabled',
  'automations:deleteTask',
  'automations:runNow',
  'automations:cancel',
  'automations:clearRuns',
  'automations:createBot',
  'automations:updateBot',
  'automations:deleteBot',
  'automations:exportBot',
  'automations:importBot',
  'automations:saveAsAgent',
  'automations:exportWidget',
  'automations:publishWidget',
  'automations:deliveries',
  'workspace:current',
  'workspace:openDialog',
  'workspace:pickChatFolder',
  'workspace:openWorkspace',
  'workspace:addFolder',
  'workspace:removeFolder',
  'workspace:saveWorkspaceAs',
  'workspace:openPath',
  'workspace:close',
  'workspace:recent',
  'workspace:readDir',
  'workspace:readFile',
  'workspace:downloadFile',
  'workspace:readBytes',
  'workspace:writeFile',
  'workspace:writeBytes',
  'workspace:createFile',
  'workspace:createDir',
  'workspace:rename',
  'workspace:trash',
  'workspace:reveal',
  'workspace:listFiles',
  'workspace:search',
  'workspace:searchPaths',
  'ai:openWebTaskResults',
  'ai:providers',
  'ai:saveProvider',
  'ai:removeProvider',
  'ai:addCustomProvider',
  'ai:deleteCustomProvider',
  'ai:models',
  'ai:settings',
  'ai:setDefaultModel',
  'ai:setRole',
  'ai:conversations',
  'ai:projectConversations',
  'ai:folderLogo',
  'ai:pickFolderLogo',
  'ai:clearFolderLogo',
  'ai:conversation',
  'ai:renameConversation',
  'ai:moveConversation',
  'ai:deleteConversation',
  'ai:exportConversation',
  'ai:usage',
  'ai:setBudget',
  'ai:setLocalOnly',
  'ai:setTheme',
  'ai:chat',
  'ai:updateChatModel',
  'ai:edit',
  'ai:abort',
  'ai:toolDecision',
  'ai:answerQuestion',
  'ai:revert',
  'ai:rewind',
  'ai:rewindPreview',
  'ai:rewindConversation',
  'ai:turnDiff',
  'ai:applyReview',
  'ai:complete',
  'ai:commitMessage',
  'ai:improvePrompt',
  'ai:translateInterface',
  'ai:autoLog',
  'ai:autoRules',
  'ai:setAutoRules',
  'ai:autoPreview',
  'ai:compactChat',
  'ai:rulesFile',
  'ai:activeRules',
  'ai:agentKit',
  'ai:createKitFile',
  'ai:resetContext',
  'git:status',
  'git:init',
  'git:stage',
  'git:unstage',
  'git:discard',
  'git:diff',
  'git:commit',
  'git:log',
  'git:show',
  'git:branches',
  'git:checkout',
  'git:deleteBranch',
  'git:sync',
  'git:stash',
  'git:addRemote',
  'git:stashList',
  'git:undoCommit',
  'git:revert',
  'git:merge',
  'github:status',
  'github:repos',
  'github:clone',
  'github:publish',
  'github:pr',
  'gcloud:status',
  'gcloud:login',
  'gcloud:prepare',
  'gcloud:useAccount',
  'gcloud:logout',
  'gcloud:projects',
  'gcloud:services',
  'gcloud:setService',
  'gcloud:datasets',
  'gcloud:tables',
  'gcloud:query',
  'gcloud:buckets',
  'gcloud:objects',
  'gcloud:sqlInstances',
  'gcloud:sqlPower',
  'gcloud:logs',
  'gcloud:resources',
  'gcloud:vmPower',
  'vercel:status',
  'vercel:setToken',
  'vercel:logout',
  'vercel:useAccount',
  'vercel:linked',
  'vercel:projects',
  'vercel:project',
  'vercel:deployments',
  'vercel:logs',
  'vercel:cancel',
  'vercel:redeploy',
  'vercel:promote',
  'vercel:removeDeployment',
  'vercel:setEnv',
  'vercel:deleteEnv',
  'vercel:addDomain',
  'vercel:removeDomain',
  'vercel:verifyDomain',
  'vercel:settings',
  'vercel:updateSettings',
  'mail:status',
  'mail:preset',
  'mail:connect',
  'mail:googleReady',
  'mail:setGoogleClient',
  'mail:googleLogin',
  'mail:logout',
  'mail:useAccount',
  'mail:folders',
  'mail:list',
  'mail:open',
  'mail:setFlag',
  'mail:trash',
  'mail:move',
  'mail:saveDraft',
  'mail:deleteDraft',
  'mail:send',
  'mail:saveAttachment',
  'cloud:status',
  'cloud:connect',
  'cloud:disconnect',
  'cloud:syncNow',
  'supabase:status',
  'supabase:setToken',
  'supabase:logout',
  'supabase:useAccount',
  'supabase:linked',
  'supabase:projects',
  'supabase:health',
  'supabase:tables',
  'supabase:preview',
  'supabase:query',
  'supabase:functions',
  'supabase:buckets',
  'supabase:restore',
  'supabase:pause',
  'supabase:columns',
  'supabase:setRls',
  'supabase:users',
  'supabase:userCount',
  'supabase:migrations',
  'supabase:files',
  'supabase:apiInfo',
  'supabase:deleteFunction',
  'supabase:deleteUser',
  'supabase:secrets',
  'supabase:setSecret',
  'supabase:deleteSecret',
  'supabase:authConfig',
  'supabase:setAuthConfig',
  'supabase:backups',
  'supabase:emailConfig',
  'supabase:setSmtp',
  'supabase:setEmailTemplate',
  'supabase:sendEmail',
  'app:prefs',
  'app:setPrefs',
  'app:settingsJson',
  'app:settingsSchema',
  'app:setSettingsJson',
  'app:keybindingsJson',
  'app:setKeybindingsJson',
  'security:run',
  'security:scan',
  'security:saveReport',
  'security:scanAbort',
  'browser:setBounds',
  'browser:navigate',
  'browser:back',
  'browser:forward',
  'browser:reload',
  'browser:stop',
  'browser:openExternal',
  'browser:history',
  'browser:suggest',
  'browser:forget',
  'browser:bookmarks',
  'browser:toggleBookmark',
  'browser:state',
  'browser:home',
  'browser:tabs',
  'browser:selectTab',
  'browser:closeTab',
  'browser:newTab',
  'browser:cookieInfo',
  'browser:importCookies',
  'browser:clearCookies',
  'browser:browserSources',
  'browser:importFromBrowser',
  'terminal:create',
  'terminal:profiles',
  'terminal:write',
  'terminal:resize',
  'terminal:kill',
  'app:openExternal',
  'app:openLink',
  'app:quit',
  'app:relaunch',
  'app:chrome',
  'app:menuBar',
  'app:popupMenu',
  'app:resumeOnLogin',
  'app:interruptedRuns',
  'app:newWindow',
  'app:installUpdate',
  'app:logError',
  'app:exportDiagnostics',
  'app:about',
  'app:checkUpdates',
  'app:exportBackup',
  'app:importBackup',
  'app:defaultApps',
  'app:setDefaultApp',
  'app:removeDefaultApp',
  'license:status',
  'license:activate',
  'license:remove',
  'license:issuer',
  'license:issue',
  'license:markIssued',
  'account:status',
  'account:register',
  'account:login',
  'account:sync',
  'account:logout',
  'account:password',
  'phone:status',
  'phone:start',
  'phone:stop',
  'phone:remote',
  'phone:resume',
  'phone:forget',
  'phone:fixed',
  'phone:allow',
  'phone:lanBrowser',
  'phone:regenerateCert',
  'phone:push',
  'phone:appInfo',
  'phone:saveApp',
  'integrations:status',
  'integrations:set',
  'integrations:clear',
  'integrations:youtubeLogin',
  'integrations:setEnabled',
  'integrations:setOption',
  'integrations:test',
  'integrations:sheetsLogin',
  'integrations:oauthStart',
  'integrations:oauthFinish',
  'bots:status',
  'bots:connect',
  'bots:disconnect',
  'whatsapp:status',
  'whatsapp:setBounds',
  'whatsapp:reload',
  'whatsapp:control',
  'whatsapp:useCurrent',
  'whatsapp:forget',
  'whatsapp:who',
  'whatsapp:remove',
  'whatsapp:test',
  'watch:status',
  'watch:configure',
  'watch:runNow',
  'watch:seen',
  'watch:dismiss',
  'debug:configs',
  'debug:start',
  'debug:stop',
  'debug:restart',
  'debug:continue',
  'debug:pause',
  'debug:step',
  'debug:scopes',
  'debug:variables',
  'debug:evaluate',
  'debug:setBreakpoints',
  'debug:startTest',
  'docker:status',
  'docker:startDesktop',
  'docker:containers',
  'docker:images',
  'docker:volumes',
  'docker:networks',
  'docker:action',
  'docker:run',
  'docker:composeFiles',
  'docker:compose',
  'docker:followLogs',
  'docker:stopLogs',
  'docker:stats',
  'docker:inspect',
  'docker:diskUsage',
  'docker:prune',
  'docker:dockerfiles',
  'docker:startJob',
  'games:status',
  'games:scan',
  'games:pickExecutable',
  'games:forgetExecutable',
  'games:openEditor',
  'games:run',
  'games:stop',
  'games:check',
  'games:frame',
  'games:export',
  'games:create',
  'games:webUrl',
  'cad:engines',
  'cad:pickNative',
  'cad:pickPython',
  'cad:render',
  'bg:status',
  'bg:download',
  'bg:cancelDownload',
  'bg:infer',
  'cad:cancel',
  'cad:export',
  'cad:create',
  'cad:readMesh',
  'sketchup:status',
  'sketchup:pick',
  'sketchup:install',
  'sketchup:inspect',
  'sketchup:open',
  'sketchup:run',
  'sketchup:readExport',
  'print:slicer',
  'print:pickSlicer',
  'print:pickProfile',
  'print:slice',
  'print:cancel',
  'print:openIn',
  'printers:list',
  'printers:save',
  'printers:remove',
  'printers:test',
  'printers:status',
  'printers:send',
  'printers:control',
  'games:openOther',
  'games:engineStatus',
  'games:pickEngine',
  'games:forgetEngine',
  'games:engineBuild',
  'games:engineStop',
  'pio:status',
  'pio:projects',
  'pio:devices',
  'pio:boards',
  'pio:startJob',
  'pio:stopJob',
  'pio:lastResult',
  'pio:createProject',
  'pio:serialOpen',
  'pio:espChatConnect',
  'pio:espChatSend',
  'pio:serialClose',
  'pio:serialWrite',
  'pio:serialState',
  'pio:serialClear',
  'pio:searchLibraries',
  'pio:libraries',
  'pio:changeLibrary',
  'mobile:tools',
  'mobile:devices',
  'mobile:avds',
  'mobile:projects',
  'mobile:startEmulator',
  'mobile:mirror',
  'mobile:screenshot',
  'mobile:followLogcat',
  'mobile:stopLogcat',
  'mobile:command',
  'mobile:input',
  'mobile:packages',
  'mobile:app',
  'mobile:apks',
  'mobile:install',
  'mobile:connect',
  'mobile:disconnect',
  'notebook:status',
  'notebook:interpreters',
  'notebook:usePython',
  'notebook:kernelspecs',
  'notebook:start',
  'notebook:execute',
  'notebook:interrupt',
  'notebook:restart',
  'notebook:shutdown',
  'notebook:complete',
  'notebook:inspect',
  'notebook:variables',
  'notebook:widgets',
  'notebook:commSend',
  'tests:discover',
  'tests:run',
  'tests:cancel',
  'tests:last',
  'tests:clear',
  'ext:search',
  'ext:icon',
  'ext:install',
  'ext:uninstall',
  'ext:list',
  'ext:setEnabled',
  'ai:nextEdit',
  'ai:suggestionOutcome',
  'ai:suggestionStats',
  'ai:suggestionStatsClear',
  'ai:mention',
  'lsp:open',
  'lsp:change',
  'lsp:save',
  'lsp:close',
  'lsp:request',
  'lsp:applyEditResult',
  'lsp:statuses',
  'lsp:restart',
  'chatSearch:search',
  'chatSearch:facets',
  'dictation:engines',
  'dictation:transcribe',
  'dictation:abort',
  'voice:backends',
  'voice:start',
  'voice:audio',
  'voice:played',
  'voice:answer',
  'voice:stop',
  'voice:narrate',
  'voice:approval',
  'voice:approvalDone',
  'audioSummary:voices',
  'audioSummary:make',
  'audioSummary:abort',
  'audioSummary:reveal',
  'knowledge:memories',
  'knowledge:addMemory',
  'knowledge:updateMemory',
  'knowledge:removeMemory',
  'knowledge:category',
  'knowledge:sensitive',
  'knowledge:setSensitive',
  'knowledge:forgetSensitive',
  'knowledge:tidyState',
  'knowledge:tidyRun',
  'knowledge:tidyApply',
  'knowledge:tidyDismiss',
  'knowledge:tidyAuto',
  'knowledge:docs',
  'knowledge:addDocs',
  'knowledge:removeDocs',
  'knowledge:reindexDocs',
  'knowledge:search',
  'knowledge:searchDocs',
  'knowledge:embedModel',
  'knowledge:setEmbedModel',
  'knowledge:projectMap',
  'knowledge:wiki',
  'knowledge:wikiStatus',
  'knowledge:mention',
  'knowledge:diagramDone',
  'knowledge:docsPages',
  'collections:list',
  'collections:save',
  'collections:remove',
  'collections:preview',
  'collections:mention',
  'mcp:status',
  'mcp:config',
  'mcp:saveConfig',
  'mcp:restart',
  'mcp:setEnabled',
  'mcp:trustProject',
  'mcp:login',
  'mcp:cancelLogin',
  'mcp:logout',
  'mcp:resources',
  'mcp:readResource',
  'mcp:unwatchResource',
  'mcp:prompts',
  'mcp:getPrompt',
  'mcp:asks',
  'mcp:answer',
  'mcp:revokeSampling',
  'mcp:setToolPermission',
  'mcp:appData',
  'mcp:appCall',
  'mcp:appRead',
  'mcp:serverStatus',
  'mcp:serverHttpToken',
  'plugins:list',
  'plugins:install',
  'plugins:inspect',
  'plugins:review',
  'plugins:remove',
  'plugins:setEnabled',
  'plugins:reveal',
  'store:status',
  'store:refresh',
  'store:install',
  'store:inspect',
  'store:remove',
  'store:updateAll',
  'store:configure',
  'store:open',
  'acp:agents',
  'acp:list',
  'acp:start',
  'acp:prompt',
  'acp:cancel',
  'acp:answer',
  'acp:setMode',
  'acp:authenticate',
  'acp:revert',
  'acp:close',
  'import:detect',
  'import:pickFolder',
  'import:plan',
  'import:apply',
  'import:last',
  'import:undo',
  'design:open',
  'design:close',
  'design:apply',
  'design:undo',
  'design:redo',
  'design:stale',
  'design:show',
  'design:detect',
  'video:tools',
  'video:pickMedia',
  'video:probe',
  'video:pickLut',
  'video:readLut',
  'video:workspacePath',
  'video:mediaUrl',
  'video:thumbnails',
  'video:waveform',
  'video:saveProject',
  'video:openProject',
  'video:autosave',
  'video:recover',
  'video:relink',
  'video:exportPath',
  'video:export',
  'video:jobs',
  'video:cancel',
  'video:reveal',
  'video:cacheSize',
  'video:clearCache',
  'video:sttEngines',
  'video:transcribe',
  'video:sttAbort',
  'video:silences',
  'video:scenes',
  'video:saveCaptions',
  'video:agentDone',
  'video:communityTransitions',
  'video:recSources',
  'video:recSelect',
  'video:recStart',
  'video:recChunk',
  'video:recFinish',
  'video:recAbort',
  'video:recMode',
  'video:recPause',
  'video:cursorTrack',
  'video:proxyUrl',
  'video:proxy',
  'video:proxyCancel',
  'helper:status',
  'helper:ask',
  'helper:pull',
  'helper:abort',
  'agents:list',
  'agents:subscribe',
  'agents:pause',
  'agents:resume',
  'agents:stop',
  'agents:approve',
  'agents:pending',
  'agents:message',
  'agents:dismiss',
  'agents:forgetChat',
  'agents:focus',
  'tasks:status',
  'tasks:create',
  'tasks:bestOfN',
  'tasks:judgeInfo',
  'tasks:judge',
  'tasks:judgeStop',
  'tasks:applyMix',
  'tasks:setupScript',
  'tasks:decide',
  'tasks:pause',
  'tasks:cancel',
  'tasks:resume',
  'tasks:merge',
  'tasks:resolveWithAgent',
  'tasks:openPr',
  'tasks:keep',
  'tasks:discard',
  'tasks:clearClosed',
  'tasks:openFolder',
  'tasks:answer',
  'tasks:reopen',
  'tasks:archiveIdle',
  'tasks:usage',
  'tasks:output',
  'tasks:diff',
  'review:run',
  'review:abort',
  'review:prs',
  'review:preview',
  'review:publish',
  'review:history',
  'review:get',
  'review:delete',
  'review:ignore',
  'media:models',
  'media:estimate',
  'media:outDir',
  'media:generate',
  'media:editImage',
  'media:abort',
  'avatar:status',
  'avatar:setKey',
  'avatar:generate',
  'avatar:abort',
  'photo:upscaleStatus',
  'photo:upscaleDownload',
  'photo:cancelDl',
  'photo:upscale',
  'photo:cloudConnected',
  'photo:cloudCutout',
  'photo:abort',
  'scene3d:info',
  'scene3d:pickBlender',
  'scene3d:openPro',
  'scene3d:bridge',
  'scene3d:setBridge',
  'scene3d:setBridgeOrigins',
  'scene3d:rotateBridgeToken',
  'scene3d:begin',
  'scene3d:frame',
  'scene3d:end',
  'scene3d:cancel',
  'scene3d:blender',
  'scene3d:pickModel',
  'scene3d:modelUrl',
  'scene3d:save',
  'scene3d:open',
  'scene3d:agentDone',
  'gen3d:info',
  'gen3d:pickImage',
  'gen3d:generate',
  'gen3d:abort',
  'playground:run',
  'playground:abort',
  'playground:code',
  'playground:adapter',
  'playground:templates',
  'playground:saveTemplate',
  'playground:deleteTemplate',
  'build:defaultParent',
  'build:pickParent',
  'build:create',
  'build:info',
  'build:recent',
  'build:deploy',
  'build:deployState',
  'dev:logTail',
  'dev:logFollow',
  'dev:openLogFolder',
  'dev:metrics',
  'dev:requests',
  'dev:requestsClear',
  'dev:openDevTools',
  'dev:openDataFolder',
  'dev:reset',
  'dev:simulate',
  'dev:exportBundle',
  'dev:redact',
] as const;
export type Channel = (typeof CHANNELS)[number];

export const EVENT_CHANNEL = 'omni:event';
