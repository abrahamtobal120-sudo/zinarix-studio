import { lang } from '../../i18n';

/** Strings of MCP Apps in the chat and of the MCP tool permissions in Settings (4.1d). */
const es = {
  head: 'Interfaz de «{s}» · {tool}',
  frameTitle: 'Interfaz de la herramienta {tool} del servidor MCP {s}',
  noNetwork: 'sin red',
  network: 'puede conectarse a {d}',
  networkN: 'puede conectarse a {n} dominios',
  gone: 'Esta interfaz ya no está disponible (se cerró la app o el servidor se reinició).',
  confirmTitle: 'La interfaz quiere usar una herramienta',
  confirmCall:
    'La interfaz de «{s}» quiere usar su herramienta «{tool}» con estos datos:\n\n{args}\n\n¿La dejas?',
  allow: 'Permitir',
  linkTitle: 'Abrir un enlace',
  linkConfirm: 'La interfaz de «{s}» quiere abrir:\n\n{url}',
  open: 'Abrir',
  messageInBox:
    'La interfaz de «{s}» dejó un mensaje en la caja de texto. Revísalo y envíalo si quieres.',
  permAllow: 'Permitir',
  permAsk: 'Preguntar',
  permBlock: 'Bloquear',
  permLabel: 'Permiso de {tool}',
  permAll: 'Todas sus herramientas',
  permAllLabel: 'Permiso de todas las herramientas de {s}',
  appBadge: 'interfaz',
  appOnly: 'solo la interfaz',
  appOnlyTitle: 'El agente no la ve: solo la usa la interfaz del servidor.',
  searchLabel: 'Buscar herramientas MCP en vez de darlas todas al agente',
  searchAuto: 'Cuando son muchas',
  searchOn: 'Siempre',
  searchOff: 'Nunca',
  searchHint:
    'Con muchas herramientas, el agente recibe «find_mcp_tools», busca las que necesita y solo esas ocupan contexto.',
};

const en: Record<keyof typeof es, string> = {
  head: '“{s}” interface · {tool}',
  frameTitle: 'Interface of the {tool} tool of the {s} MCP server',
  noNetwork: 'no network',
  network: 'may connect to {d}',
  networkN: 'may connect to {n} domains',
  gone: 'This interface is no longer available (the app closed or the server restarted).',
  confirmTitle: 'The interface wants to use a tool',
  confirmCall:
    'The “{s}” interface wants to use its “{tool}” tool with this data:\n\n{args}\n\nAllow it?',
  allow: 'Allow',
  linkTitle: 'Open a link',
  linkConfirm: 'The “{s}” interface wants to open:\n\n{url}',
  open: 'Open',
  messageInBox:
    'The “{s}” interface left a message in the message box. Check it and send it if you want.',
  permAllow: 'Allow',
  permAsk: 'Ask',
  permBlock: 'Block',
  permLabel: 'Permission of {tool}',
  permAll: 'All its tools',
  permAllLabel: 'Permission of every tool of {s}',
  appBadge: 'interface',
  appOnly: 'interface only',
  appOnlyTitle: 'The agent does not see it: only the server’s interface uses it.',
  searchLabel: 'Search MCP tools instead of giving them all to the agent',
  searchAuto: 'When there are many',
  searchOn: 'Always',
  searchOff: 'Never',
  searchHint:
    'With many tools, the agent gets “find_mcp_tools”, searches the ones it needs and only those take context.',
};

export function tma(key: keyof typeof es, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}
