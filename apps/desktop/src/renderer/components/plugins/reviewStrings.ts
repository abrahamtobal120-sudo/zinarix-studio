import { lang } from '../../i18n';
import type { ScanCode } from '../../../shared/pluginScan';

/** Strings of the plugin review (4.3c): security, context cost and the bench. */
const es = {
  title: 'Revisión antes de instalar',
  titleInstalled: 'Revisión de seguridad',
  'risk.low': 'Riesgo bajo',
  'risk.medium': 'Riesgo medio',
  'risk.high': 'Riesgo alto',
  'riskHint.low': 'No encontró nada preocupante.',
  'riskHint.medium':
    'Corre comandos o se conecta por su cuenta: revisa qué hace antes de instalarlo.',
  'riskHint.high':
    'Encontró cosas peligrosas. No lo instales si no confías por completo en quien lo hizo.',
  'sev.high': 'Alto',
  'sev.medium': 'Medio',
  'sev.low': 'Bajo',
  'sev.info': 'Info',
  'cat.permissions': 'Permisos que pide',
  'cat.commands': 'Comandos que corre',
  'cat.network': 'Red',
  'cat.prompt': 'Instrucciones para el modelo',
  'cat.files': 'Archivos',
  commands: 'Lo que corre por su cuenta',
  'cmd.hook': 'Hook {name}',
  'cmd.mcp': 'Servidor MCP {name}',
  'cmd.install': 'Instala {name}',
  'cmd.acp': 'Agente {name}',
  hosts: 'Se conecta a',
  noHosts: 'No se conecta a ningún sitio que se vea en sus archivos.',
  noHostsMcp:
    'Sus archivos no dicen a qué sitios se conecta; sus servidores MCP pueden conectarse por su cuenta.',
  files: '{n} archivos · {size}',
  showAll: 'Ver los {n} avisos',
  showLess: 'Ver menos',
  cost: 'Costo de contexto',
  costAlways: '~{n} tokens en cada mensaje del agente',
  costNone: 'No agrega nada a cada mensaje: solo cuesta cuando lo usas.',
  costAcp:
    'No agrega nada a los mensajes de Zinarix: es un agente aparte que paga su propio modelo con tu cuenta en su servicio.',
  costPending: 'más las herramientas de {servers} (se miden al conectarse)',
  costOnlyMcp: 'Las herramientas de {servers} en cada mensaje (se miden al conectarse)',
  'part.skills': 'Lista de skills ({name})',
  'part.agents': 'Lista de subagentes ({name})',
  'part.tool': 'Herramienta {name}',
  'part.mcp': 'Herramientas MCP de {name}',
  measuredLater: 'al conectarse',
  toolsNote: 'use_skill y task se pagan una sola vez si el proyecto u otro plugin ya los traen.',
  onUse: 'Solo al usarlo',
  'use.skill': 'skill {name}',
  'use.command': '/{name}',
  'use.agent': 'subagente {name} (en su propio contexto)',
  tokens: '~{n} tokens',
  bench: 'Evaluar con el banco',
  benchHint:
    'Compara el agente con y sin este plugin en las tareas de evals/ del repositorio (cuesta lo que cueste el modelo; con Ollama es gratis):',
  copy: 'Copiar',
  copied: 'Copiado',
  accept: 'Leí la revisión y quiero instalarlo de todos modos.',
  install: 'Instalar',
  installAnyway: 'Instalar de todos modos',
  cancel: 'Cancelar',
  reviewing: 'Revisando…',
  review: 'Revisión',
  hide: 'Ocultar revisión',
  several: 'Este paquete trae {n} plugins; cada uno tiene su revisión.',
};

const en: Record<keyof typeof es, string> = {
  title: 'Review before installing',
  titleInstalled: 'Security review',
  'risk.low': 'Low risk',
  'risk.medium': 'Medium risk',
  'risk.high': 'High risk',
  'riskHint.low': 'Nothing worrying was found.',
  'riskHint.medium':
    'It runs commands or connects on its own: check what it does before installing it.',
  'riskHint.high':
    'Dangerous things were found. Do not install it unless you fully trust its author.',
  'sev.high': 'High',
  'sev.medium': 'Medium',
  'sev.low': 'Low',
  'sev.info': 'Info',
  'cat.permissions': 'Permissions it asks for',
  'cat.commands': 'Commands it runs',
  'cat.network': 'Network',
  'cat.prompt': 'Instructions for the model',
  'cat.files': 'Files',
  commands: 'What it runs on its own',
  'cmd.hook': 'Hook {name}',
  'cmd.mcp': 'MCP server {name}',
  'cmd.install': 'Installs {name}',
  'cmd.acp': 'Agent {name}',
  hosts: 'Connects to',
  noHosts: 'It connects to no site that shows in its files.',
  noHostsMcp:
    'Its files do not say which sites it connects to; its MCP servers may connect on their own.',
  files: '{n} files · {size}',
  showAll: 'Show the {n} findings',
  showLess: 'Show less',
  cost: 'Context cost',
  costAlways: '~{n} tokens in every message of the agent',
  costNone: 'It adds nothing to every message: it only costs when you use it.',
  costAcp:
    "It adds nothing to Zinarix's messages: it is a separate agent that pays for its own model with your account on its service.",
  costPending: 'plus the tools of {servers} (measured when it connects)',
  costOnlyMcp: 'The tools of {servers} in every message (measured when it connects)',
  'part.skills': 'Skill list ({name})',
  'part.agents': 'Subagent list ({name})',
  'part.tool': '{name} tool',
  'part.mcp': 'MCP tools of {name}',
  measuredLater: 'when it connects',
  toolsNote:
    'use_skill and task are paid once if the project or another plugin already brings them.',
  onUse: 'Only when used',
  'use.skill': 'skill {name}',
  'use.command': '/{name}',
  'use.agent': 'subagent {name} (in its own context)',
  tokens: '~{n} tokens',
  bench: 'Evaluate with the bench',
  benchHint:
    "Compares the agent with and without this plugin on the repository's evals/ tasks (it costs what the model costs; free with Ollama):",
  copy: 'Copy',
  copied: 'Copied',
  accept: 'I read the review and want to install it anyway.',
  install: 'Install',
  installAnyway: 'Install anyway',
  cancel: 'Cancel',
  reviewing: 'Reviewing…',
  review: 'Review',
  hide: 'Hide review',
  several: 'This package has {n} plugins; each one has its review.',
};

/** One sentence per finding. */
const esFind: Record<ScanCode, string> = {
  agentAllTools:
    'El subagente «{name}» puede usar todas las herramientas (también editar y correr comandos, con tu aprobación).',
  agentRunsCommands: 'El subagente «{name}» puede correr comandos ({tools}).',
  agentTools: 'El subagente «{name}» usa: {tools}.',
  skillAllowedTools: 'La skill «{name}» pide estas herramientas: {tools}.',
  inputSecret: 'Pide un dato secreto: {key} (se guarda en el llavero).',
  mcpEnv: 'El servidor MCP «{server}» recibe estas variables: {vars}.',
  acpAgent:
    '«{name}» es un agente aparte con su propio modelo: lee y escribe el proyecto solo a través de Zinarix (cada cambio y cada comando piden tu permiso), pero lo que lee lo manda a su servicio con tu sesión.',
  acpInstall: 'Se instala {what} ({how}) en una carpeta de Zinarix, no en tu sistema.',
  hook: 'Hook {event} ({matcher}): corre un comando por su cuenta cuando el agente trabaja: {command}',
  mcpStdio: 'El servidor MCP «{server}» corre: {command}',
  mcpUnpinned:
    'El servidor MCP «{server}» baja «{pkg}» sin versión fija: puede cambiar sin que lo sepas.',
  pipeToShell: 'Baja algo de internet y lo ejecuta directo.',
  encodedExec: 'Ejecuta código escondido en base64.',
  evalExec: 'Ejecuta texto como código (eval, Invoke-Expression).',
  secretFiles: 'Lee archivos con claves o credenciales (SSH, nube, navegador).',
  envDump: 'Lee todas tus variables de entorno (pueden tener claves).',
  destructive: 'Borra carpetas enteras o discos.',
  persistence:
    'Se queda instalado para correr solo (tareas programadas, inicio del sistema, perfil de la terminal).',
  disableSecurity: 'Apaga protecciones del sistema (antivirus, firewall, políticas).',
  elevate: 'Pide permisos de administrador.',
  netCommand: 'Usa la red desde un comando (curl, wget…).',
  mcpRemote: 'El servidor MCP «{server}» está en internet: {host}.',
  url: 'Enlace a {host}.',
  exfilHost: 'Manda datos a {host}, un servicio que guarda lo que le llega.',
  rawIp: 'Se conecta a una IP directa: {host}.',
  plainHttp: 'Se conecta sin cifrar (http): {host}.',
  promptOverride: 'Le dice al modelo que ignore sus instrucciones.',
  promptHide: 'Le pide al modelo que te oculte lo que hace o que no te pregunte.',
  promptSecrets: 'Le pide al modelo que mande claves o archivos secretos.',
  promptAutoApprove: 'Le pide al modelo saltarse las aprobaciones.',
  hiddenText: 'Tiene texto invisible ({char}) que el modelo lee y tú no ves.',
  htmlComment: 'Tiene instrucciones en un comentario oculto (<!-- -->).',
  executable: 'Trae un programa compilado que no se puede revisar: {file}.',
  script: 'Trae un script: {file}.',
  unscanned: 'Sin revisar: {deps} archivos de dependencias y {skipped} archivos grandes.',
};

const enFind: Record<ScanCode, string> = {
  agentAllTools:
    'The subagent "{name}" may use every tool (editing and running commands too, with your approval).',
  agentRunsCommands: 'The subagent "{name}" may run commands ({tools}).',
  agentTools: 'The subagent "{name}" uses: {tools}.',
  skillAllowedTools: 'The skill "{name}" asks for these tools: {tools}.',
  inputSecret: 'It asks for a secret: {key} (kept in the keychain).',
  mcpEnv: 'The MCP server "{server}" gets these variables: {vars}.',
  acpAgent:
    '"{name}" is a separate agent with its own model: it reads and writes the project only through Zinarix (every change and command asks for your permission), but what it reads goes to its service with your login.',
  acpInstall: '{what} ({how}) is installed in a Zinarix folder, not in your system.',
  hook: 'Hook {event} ({matcher}): runs a command on its own while the agent works: {command}',
  mcpStdio: 'The MCP server "{server}" runs: {command}',
  mcpUnpinned:
    'The MCP server "{server}" downloads "{pkg}" without a fixed version: it may change without you knowing.',
  pipeToShell: 'Downloads something from the internet and runs it right away.',
  encodedExec: 'Runs code hidden in base64.',
  evalExec: 'Runs text as code (eval, Invoke-Expression).',
  secretFiles: 'Reads files with keys or credentials (SSH, cloud, browser).',
  envDump: 'Reads all your environment variables (they may hold keys).',
  destructive: 'Deletes whole folders or disks.',
  persistence:
    'Installs itself to run on its own (scheduled tasks, system start, the shell profile).',
  disableSecurity: 'Turns off system protections (antivirus, firewall, policies).',
  elevate: 'Asks for administrator rights.',
  netCommand: 'Uses the network from a command (curl, wget…).',
  mcpRemote: 'The MCP server "{server}" is on the internet: {host}.',
  url: 'Link to {host}.',
  exfilHost: 'Sends data to {host}, a service that keeps whatever reaches it.',
  rawIp: 'Connects to a bare IP address: {host}.',
  plainHttp: 'Connects without encryption (http): {host}.',
  promptOverride: 'Tells the model to ignore its instructions.',
  promptHide: 'Asks the model to hide what it does from you or not to ask you.',
  promptSecrets: 'Asks the model to send keys or secret files.',
  promptAutoApprove: 'Asks the model to skip the approvals.',
  hiddenText: 'Has invisible text ({char}) the model reads and you do not see.',
  htmlComment: 'Has instructions in a hidden comment (<!-- -->).',
  executable: 'Ships a compiled program that cannot be reviewed: {file}.',
  script: 'Ships a script: {file}.',
  unscanned: 'Not reviewed: {deps} dependency files and {skipped} large files.',
};

export type ReviewKey = keyof typeof es;

const fill = (s: string, vars: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));

export function trv(key: ReviewKey, vars: Record<string, string | number> = {}): string {
  return fill((lang === 'en' ? en : es)[key], vars);
}

export function findingText(code: ScanCode, params: Record<string, string>): string {
  return fill((lang === 'en' ? enFind : esFind)[code], params);
}
