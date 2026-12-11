import type { ComponentType } from 'react';
import { commands, defaultKeys } from '../../commands';
import { lang, t } from '../../i18n';
import { tl as tlsp } from '../../i18nLsp';
import { tl } from '../../layout/i18nLayout';
import { lazyNamed } from '../../lazy';
import type { SettingEntry } from '../../settingsSearch';
import type { State } from '../../store';
// Not deferred: its name in the navigation comes from its own strings.
import { AccountSection, ta } from '../AccountSection';
import { tar } from './autoRulesStrings';
import { accessibilityRows } from '../../a11ySettings';
import { tax } from './a11yStrings';
import { tab } from './aboutStrings';
// Not deferred: the name of the section comes from its strings.
import { tpl } from '../plugins/pluginStrings';
import { tst } from '../plugins/storeStrings';
import { tim } from './importStrings';
import { tbk } from './backupStrings';
import { tda } from './defaultAppsStrings';
import type { IconName } from '../Icon';

/**
 * The sections of the Settings dialog, in the order of its navigation. Adding a section is adding
 * one entry to SECTIONS: the dialog draws its button, its body and its search results from it.
 */

export type SectionId =
  | 'appearance'
  /** Rediseño F6.5.1: every accessibility preference of table 0.7. */
  | 'accessibility'
  | 'editor'
  /** 4.5a: import from VS Code, Cursor, Windsurf and JetBrains. */
  | 'import'
  /** Export and import everything (chats, settings, accounts, keys) in one encrypted file. */
  | 'backup'
  /** Varen as the default app for code files and web links. */
  | 'defaults'
  | 'ai'
  /** Fase 1.5b: the rules of the "Auto" model. */
  | 'autoModel'
  | 'memories'
  | 'docs'
  | 'mcp'
  /** 4.3a: plugins (skills, commands, hooks, subagents and MCP from one folder or .zip). */
  | 'plugins'
  /** 4.3b: the plugin store (signed catalog). */
  | 'store'
  | 'cloud'
  | 'integrations'
  | 'browser'
  | 'phone'
  | 'account'
  | 'keys'
  /** Only for the app's owner: make and hand out license keys. */
  | 'owner'
  /** Rediseño F7.2.1: version, build data and "Copy details". Always the last one. */
  | 'about';

/** What the dialog hands to every section (only Shortcuts uses it: a search fills its filter). */
export type SectionProps = { filter: string; setFilter: (filter: string) => void };

/**
 * One row the search of the dialog finds: its visible label (the dialog scrolls to the row with
 * that text), its help text, words people type that the label lacks and, for a shortcut, its
 * command.
 */
export type SettingRow = [label: string, hint?: string, keywords?: string, command?: string];

export interface SettingsSection {
  id: SectionId;
  /** Name in the navigation and next to the search results. */
  label: () => string;
  icon: IconName;
  /** The body, loaded the first time the section is shown. */
  Component: ComponentType<SectionProps>;
  /** Left out of the navigation and the search unless this says yes. */
  visible?: (s: State) => boolean;
  /** The rows the search finds in this section. */
  search?: (s: State) => SettingRow[];
}

export const SECTIONS: readonly SettingsSection[] = [
  {
    id: 'appearance',
    label: () => t('setAppearance'),
    icon: 'palette',
    Component: lazyNamed(() => import('./AppearanceSection'), 'AppearanceSection'),
    search: () => [
      [t('setTheme'), undefined, 'theme tema color dark light oscuro claro'],
      [t('setLanguage'), t('setLanguageHint'), 'language idioma español english inglés'],
      [t('setUiZoom'), t('setUiZoomHint'), 'zoom scale escala tamaño interfaz'],
      [
        tl('lyWindowEffects'),
        tl('lyWindowEffectsHint'),
        'animations animaciones blur transparencia',
      ],
      [t('setFontSize'), undefined, 'font size fuente letra tamaño'],
      [t('setFontFamily'), undefined, 'font family fuente letra tipografía'],
    ],
  },
  {
    id: 'accessibility',
    label: () => tax('title'),
    icon: 'eye',
    Component: lazyNamed(() => import('./AccessibilitySection'), 'AccessibilitySection'),
    search: () => accessibilityRows(),
  },
  {
    id: 'editor',
    label: () => t('setEditor'),
    icon: 'edit',
    Component: lazyNamed(() => import('./EditorSection'), 'EditorSection'),
    search: () => [
      [t('setTabSize'), undefined, 'tab indent sangría espacios tabulación'],
      [t('setWordWrap'), undefined, 'word wrap ajuste de línea'],
      [t('setMinimap'), undefined, 'minimap minimapa'],
      [t('setLineNumbers'), undefined, 'line numbers números de línea'],
      [t('setFormatOnSave'), t('setFormatOnSaveHint'), 'format prettier formatear'],
      [t('setAutoSave'), t('setAutoSaveHint'), 'autosave guardado automático'],
    ],
  },
  {
    id: 'ai',
    label: () => t('setAi'),
    icon: 'agent',
    Component: lazyNamed(() => import('./AiSection'), 'AiSection'),
    search: () => [
      [t('setInline'), t('setInlineHint'), 'autocomplete autocompletado copilot ghost text tab'],
      [t('setInlineModel'), undefined, 'model modelo autocomplete'],
      [tlsp('nextEditSetting'), tlsp('nextEditSettingHint'), 'next edit siguiente edición'],
      [tlsp('autoImportSetting'), tlsp('autoImportSettingHint'), 'import importar'],
      [t('setRules'), t('setRulesHint'), 'rules reglas agents.md instrucciones'],
      [t('setLocalOnly'), t('setLocalOnlyHint'), 'local offline privacy privacidad ollama'],
      [t('hlpSetTitle'), undefined, 'helper ayudante assistant'],
    ],
  },
  {
    id: 'autoModel',
    label: () => tar('title'),
    icon: 'sparkle',
    Component: lazyNamed(() => import('./AutoRulesSection'), 'AutoRulesSection'),
    search: () => [
      [tar('title'), tar('intro'), 'auto modelo automático router reglas rules elegir modelo'],
      [tar('local'), tar('localHint'), 'ollama local lm studio'],
      [tar('exclude'), tar('excludeHint'), 'excluir exclude proveedor'],
      [tar('budget'), tar('budgetHint'), 'presupuesto budget'],
      [tar('tryTitle'), tar('tryHint'), 'probar test try'],
    ],
  },
  {
    id: 'mcp',
    label: () => 'MCP',
    icon: 'plug',
    Component: lazyNamed(() => import('../McpSettings'), 'McpSection'),
    search: () => [['MCP', undefined, 'servers servidores tools herramientas plugins']],
  },
  {
    id: 'import',
    label: () => tim('title'),
    icon: 'inbox',
    Component: lazyNamed(() => import('./ImportSection'), 'ImportSection'),
    search: () => [
      [
        tim('title'),
        tim('hint'),
        'importar import vscode vs code cursor windsurf jetbrains intellij pycharm webstorm migrar ajustes atajos keymap tema fragmentos snippets extensiones',
      ],
    ],
  },
  {
    id: 'backup',
    label: () => tbk('title'),
    icon: 'archive',
    Component: lazyNamed(() => import('./BackupSection'), 'BackupSection'),
    search: () => [
      [tbk('exportTitle'), tbk('lead'), tbk('keywords')],
      [tbk('importTitle'), tbk('importHint'), tbk('keywords')],
    ],
  },
  {
    id: 'defaults',
    label: () => tda('title'),
    icon: 'star',
    Component: lazyNamed(() => import('./DefaultAppsSection'), 'DefaultAppsSection'),
    search: () => [
      [tda('filesTitle'), tda('filesHint'), tda('keywords')],
      [tda('imagesTitle'), tda('imagesHint'), tda('keywords')],
      [tda('modelsTitle'), tda('modelsHint'), tda('keywords')],
      [tda('mediaTitle'), tda('mediaHint'), tda('keywords')],
      [tda('browserTitle'), tda('browserHint'), tda('keywords')],
      [tda('mailTitle'), tda('mailHint'), tda('keywords')],
      [tda('menuTitle'), tda('menuHint'), tda('keywords')],
    ],
  },
  {
    id: 'plugins',
    label: () => tpl('title'),
    icon: 'package',
    Component: lazyNamed(() => import('../plugins/PluginsSection'), 'PluginsSection'),
    search: () => [
      [
        tpl('title'),
        tpl('hint'),
        'plugin plugins claude code kiro power skills comandos hooks subagentes extensiones zip',
      ],
    ],
  },
  {
    id: 'store',
    label: () => tst('title'),
    icon: 'download',
    Component: lazyNamed(() => import('../plugins/PluginStore'), 'PluginStore'),
    search: () => [
      [
        tst('title'),
        tst('hint'),
        'tienda store marketplace catálogo catalog instalar install mcp skills plugins github notion stripe',
      ],
    ],
  },
  {
    id: 'memories',
    label: () => t('setMemories'),
    icon: 'archive',
    Component: lazyNamed(() => import('../KnowledgeSettings'), 'MemoriesSection'),
    search: () => [[t('setMemories'), undefined, 'memory memoria recordar remember']],
  },
  {
    id: 'docs',
    label: () => t('setDocsNav'),
    icon: 'books',
    Component: lazyNamed(() => import('../KnowledgeSettings'), 'DocsSection'),
    search: () => [
      [t('setDocs'), undefined, 'docs documentation documentación index indexar'],
      [t('setEmbed'), undefined, 'embeddings semantic search búsqueda semántica'],
    ],
  },
  {
    id: 'cloud',
    label: () => t('cloudTitle'),
    icon: 'cloud',
    Component: lazyNamed(() => import('../CloudSettings'), 'CloudSection'),
    search: () => [[t('cloudTitle'), undefined, 'sync sincronizar backup respaldo cuenta account']],
  },
  {
    id: 'integrations',
    label: () => (lang === 'en' ? 'Integrations' : 'Integraciones'),
    icon: 'plug',
    Component: lazyNamed(() => import('./IntegrationsSection'), 'IntegrationsSection'),
    search: () => [
      [
        lang === 'en' ? 'Integrations' : 'Integraciones',
        undefined,
        'sentry github issues linear jira cloudflare netlify stripe figma firebase expo eas testflight google play kubernetes kubectl kicad itch steam youtube thingiverse api key token clave aws s3 lambda neon planetscale turso upstash redis railway fly render notion slack discord webhook app store connect posthog plausible resend postmark tiktok instagram reels printables makerworld sketchfab freesound pixabay home assistant bambu jlcpcb mercado pago mercado libre google sheets hojas airtable',
      ],
    ],
  },
  {
    id: 'browser',
    label: () => t('setBrowser'),
    icon: 'globe',
    Component: lazyNamed(() => import('../BrowserSettings'), 'BrowserSection'),
    search: () => [
      [t('browserCookiesTitle'), undefined, 'cookies sesión login'],
      [t('browserCookiesDirectTitle'), undefined, 'cookies'],
      [t('browserDataTitle'), undefined, 'clear data borrar datos caché cache historial'],
    ],
  },
  {
    id: 'phone',
    label: () => t('phoneTitle'),
    icon: 'smartphone',
    Component: lazyNamed(() => import('./PhoneSection'), 'PhoneSection'),
    search: () => [
      [t('phoneEnable'), t('phoneEnableHint'), 'phone celular móvil remote remoto qr'],
      [t('botsTitle'), undefined, 'telegram discord bot'],
    ],
  },
  {
    id: 'account',
    label: () => ta('title'),
    icon: 'users',
    Component: AccountSection,
    search: () => [
      [
        ta('title'),
        ta('lead'),
        'login sign in register cuenta sesión registrarse usuario contraseña',
      ],
      [ta('licenses'), undefined, 'license licencia clave key plan pro'],
      [ta('messages'), undefined, 'avisos noticias news notice'],
    ],
  },
  {
    id: 'keys',
    label: () => t('shortcuts'),
    icon: 'keyboard',
    Component: lazyNamed(() => import('./KeysSection'), 'KeysSection'),
    // Every command, found by its name or its keys.
    search: (s) => {
      const defaults = defaultKeys();
      const custom = s.prefs.keybindings;
      return commands()
        .filter((c) => c.id !== 'app.requestClose')
        .map((c) => [c.label, undefined, custom[c.id] ?? defaults[c.id] ?? '', c.id]);
    },
  },
  {
    id: 'owner',
    label: () => t('setOwnerKeys'),
    icon: 'key',
    Component: lazyNamed(() => import('../OwnerKeys'), 'OwnerKeysSection'),
    visible: (s) => s.license.plan === 'owner',
    search: () => [[t('setOwnerKeys'), undefined, 'license licencia keys claves']],
  },
  {
    id: 'about',
    label: () => tab('title'),
    icon: 'info',
    Component: lazyNamed(() => import('./AboutSection'), 'AboutSection'),
    search: () => [
      [tab('title'), tab('lead'), tab('searchKeywords')],
      [tab('rowVersion'), undefined, 'version versión número number'],
      [tab('rowCommit'), undefined, 'commit hash git sha'],
      [tab('rowBuilt'), undefined, 'build fecha date compilación'],
      [tab('rowOs'), undefined, 'windows macos linux os sistema'],
      [tab('copyAll'), undefined, 'copiar copy reporte report bug'],
      [tab('checkUpdates'), undefined, tab('searchUpdatesKeywords')],
      [t('exportDiagnostics'), undefined, tab('searchDiagnosticsKeywords')],
      [tab('showVersion'), tab('showVersionHint'), tab('searchStatusKeywords')],
    ],
  },
];

/** The sections this state shows. */
export function visibleSections(s: State): SettingsSection[] {
  return SECTIONS.filter((x) => !x.visible || x.visible(s));
}

/**
 * What the search box of the dialog looks through: every row of the shown sections, with the
 * section it lives in.
 */
export function settingEntries(s: State): SettingEntry[] {
  return visibleSections(s).flatMap((sec) => {
    const sectionLabel = sec.label();
    return (sec.search?.(s) ?? []).map(([label, hint, keywords, command]) => ({
      section: sec.id,
      sectionLabel,
      label,
      hint,
      keywords,
      command,
    }));
  });
}
