import { lang } from '../../i18n';

/** Strings of Settings → Plugins (4.3a). */
const es = {
  title: 'Plugins',
  hint: 'Un plugin es una carpeta (o un .zip) con skills, comandos «/», hooks, subagentes y servidores MCP para el agente, en todos tus proyectos. Sirven los plugins de Claude Code y los Powers de Kiro.',
  installFolder: 'Instalar desde una carpeta',
  installZip: 'Instalar desde un .zip',
  installing: 'Instalando…',
  installed: 'Instalado: {names}',
  none: 'No tienes plugins instalados.',
  noneHint: 'Instala uno desde una carpeta o un .zip descargado.',
  enabled: 'Activado',
  remove: 'Quitar',
  removeConfirm: '¿Quitar el plugin «{name}»? Se borra su carpeta.',
  removed: 'Plugin quitado: {name}',
  reveal: 'Abrir su carpeta',
  skills: 'Skills',
  commands: 'Comandos',
  agents: 'Subagentes',
  hooks: 'Hooks',
  mcp: 'MCP',
  nothing: 'No agrega nada que Zinarix use.',
  broken: 'No se puede leer: {e}',
  hooksNote: 'Sus hooks se aprueban en el chat la primera vez que el agente los va a ejecutar.',
  'f.zinarix': 'Zinarix',
  'f.claude': 'Claude Code',
  'f.kiro': 'Kiro Power',
  'f.folder': 'Carpeta',
  by: 'de {author}',
  scope: 'plugin {name}',
};

const en: Record<keyof typeof es, string> = {
  title: 'Plugins',
  hint: 'A plugin is a folder (or a .zip) with skills, "/" commands, hooks, subagents and MCP servers for the agent, in all your projects. Claude Code plugins and Kiro Powers work too.',
  installFolder: 'Install from a folder',
  installZip: 'Install from a .zip',
  installing: 'Installing…',
  installed: 'Installed: {names}',
  none: 'You have no plugins installed.',
  noneHint: 'Install one from a folder or a downloaded .zip.',
  enabled: 'On',
  remove: 'Remove',
  removeConfirm: 'Remove the plugin "{name}"? Its folder is deleted.',
  removed: 'Plugin removed: {name}',
  reveal: 'Open its folder',
  skills: 'Skills',
  commands: 'Commands',
  agents: 'Subagents',
  hooks: 'Hooks',
  mcp: 'MCP',
  nothing: 'It adds nothing Zinarix uses.',
  broken: 'It cannot be read: {e}',
  hooksNote: 'Its hooks are approved in the chat the first time the agent is about to run them.',
  'f.zinarix': 'Zinarix',
  'f.claude': 'Claude Code',
  'f.kiro': 'Kiro Power',
  'f.folder': 'Folder',
  by: 'by {author}',
  scope: 'plugin {name}',
};

export type TplKey = keyof typeof es;

export function tpl(key: TplKey, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}
