import { useEffect, useState } from 'react';
import {
  INTEGRATIONS,
  type IntegrationId,
  type IntegrationInfo,
  type IntegrationStatus,
} from '../../../shared/integrations';
import { confirmDialog } from '../../confirm';
import { lang } from '../../i18n';
import { api, toast } from '../../store';
import { Button, Input } from '../../ui';
import { OptionalIntegrations, isOptionalIntegration } from './OptionalIntegrations';

/**
 * Settings → Integraciones: the keys of the services the agent can use (Sentry, Linear, Jira,
 * Cloudflare, Netlify, Stripe in test mode, Figma, Thingiverse, itch.io, Steam), the Google
 * sign-in for YouTube, and whether the CLIs of the others (gh, firebase, eas, kubectl,
 * kicad-cli) are installed. Keys go to the system keychain and never come back here.
 */

const es = {
  intro:
    'Conecta los servicios que la IA puede usar en modo Agente. Las claves se guardan en el llavero del sistema y nunca se muestran al modelo. Cada cambio que la IA haga en un servicio te pide aprobación.',
  connected: 'Conectado',
  missing: 'Sin conectar',
  installed: 'Instalado',
  notInstalled: 'No instalado',
  save: 'Guardar',
  remove: 'Quitar',
  removeConfirm: '¿Quitar la conexión con {name}? Se borra la clave guardada.',
  saved: 'Guardado: {name}',
  savedSecret: '•••• guardada (déjalo vacío para conservarla)',
  howTo: 'Cómo sacar la clave',
  install: 'Cómo instalarlo',
  googleLogin: 'Iniciar sesión con Google',
  googleLogout: 'Cerrar sesión',
  googleWait: 'Termina el inicio de sesión en el navegador…',
  askAgent: 'Pídeselo a la IA, por ejemplo:',
  bots: 'Telegram y Discord (controlar Zinarix desde el chat) están en Configuración → Celular → Bots.',
};
const en: typeof es = {
  intro:
    'Connect the services the AI can use in Agent mode. Keys are stored in the system keychain and are never shown to the model. Every change the AI makes in a service asks for your approval.',
  connected: 'Connected',
  missing: 'Not connected',
  installed: 'Installed',
  notInstalled: 'Not installed',
  save: 'Save',
  remove: 'Remove',
  removeConfirm: 'Remove the connection with {name}? The saved key is deleted.',
  saved: 'Saved: {name}',
  savedSecret: '•••• saved (leave empty to keep it)',
  howTo: 'How to get the key',
  install: 'How to install it',
  googleLogin: 'Sign in with Google',
  googleLogout: 'Sign out',
  googleWait: 'Finish signing in in the browser…',
  askAgent: 'Ask the AI, for example:',
  bots: 'Telegram and Discord (control Zinarix from a chat) are in Settings → Phone → Bots.',
};

function ti(key: keyof typeof es, vars: Record<string, string> = {}): string {
  return (lang === 'en' ? en : es)[key].replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

/** One example request per service, so the user knows what to ask. */
const EXAMPLES: Partial<Record<IntegrationId, string>> = {
  sentry: '"Revisa el error más frecuente de Sentry y arréglalo"',
  github: '"Toma el issue #42, crea la rama, resuélvelo y abre el PR"',
  linear: '"Trabaja en el issue ENG-12 de Linear"',
  jira: '"Lista mis issues abiertos de Jira del sprint"',
  cloudflare: '"Muestra los registros DNS de mi dominio en Cloudflare"',
  netlify: '"¿Por qué falló el último despliegue de Netlify?"',
  stripe: '"Crea un producto Pro de 9 USD al mes en Stripe de prueba"',
  figma: '"Convierte este frame de Figma en un componente React: <enlace>"',
  firebase: '"Despliega el hosting de Firebase"',
  eas: '"Compila la app con EAS y súbela a TestFlight"',
  kubernetes: '"¿Por qué se reinicia el pod de la API?"',
  kicad: '"Revisa el DRC de la placa y exporta los Gerber"',
  itch: '"Exporta el juego para web y publícalo en itch.io"',
  steam: '"Sube la compilación de Windows a la rama beta de Steam"',
  youtube: '"Exporta el video y súbelo a YouTube como oculto"',
  thingiverse: '"Exporta el STL y publícalo en Thingiverse"',
};

function Card({
  info,
  status,
  onStatus,
}: {
  info: IntegrationInfo;
  status?: IntegrationStatus;
  onStatus: (s: IntegrationStatus[]) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const saved = status?.values ?? {};
  const cli = !info.fields.length && info.id !== 'youtube';
  const run = async (fn: () => Promise<IntegrationStatus[]>, done?: string) => {
    setBusy(true);
    try {
      onStatus(await fn());
      if (done) toast(done);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  // Non-secret fields start with what was saved, so the user edits instead of retyping.
  const value = (key: string, secret?: boolean) =>
    values[key] ?? (secret ? '' : (saved[key] ?? ''));
  const ok = status?.connected === true;
  return (
    <div className="bot-card integration-card">
      <h4>
        {info.name}{' '}
        <span className={`small ${ok ? '' : 'dim'}`}>
          · {cli ? ti(ok ? 'installed' : 'notInstalled') : ti(ok ? 'connected' : 'missing')}
        </span>
      </h4>
      <p className="small">{info.about}</p>
      {status?.detail && <p className="dim small">{status.detail}</p>}
      <p className="dim small">{info.help}</p>
      {EXAMPLES[info.id] && (
        <p className="dim small">
          {ti('askAgent')} {EXAMPLES[info.id]}
        </p>
      )}
      {info.fields.map((f) => (
        <div className="phone-url" key={f.key}>
          <Input
            type={f.secret ? 'password' : 'text'}
            aria-label={`${info.name} · ${f.label}`}
            placeholder={f.secret && saved[f.key] ? ti('savedSecret') : (f.placeholder ?? f.label)}
            title={f.label}
            value={value(f.key, f.secret)}
            onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
          />
        </div>
      ))}
      <div className="phone-url">
        {info.fields.length > 0 && (
          <Button
            disabled={busy}
            onClick={() =>
              void run(
                async () => {
                  const merged: Record<string, string> = {};
                  for (const f of info.fields) merged[f.key] = value(f.key, f.secret);
                  const r = await api().integrations.set(info.id, merged);
                  setValues({});
                  return r;
                },
                ti('saved', { name: info.name }),
              )
            }
          >
            {ti('save')}
          </Button>
        )}
        {info.id === 'youtube' && !ok && (
          <Button
            disabled={busy}
            onClick={() => {
              toast(ti('googleWait'));
              void run(() => api().integrations.youtubeLogin());
            }}
          >
            {ti('googleLogin')}
          </Button>
        )}
        {(info.fields.length > 0 || info.id === 'youtube') && ok && (
          <Button
            disabled={busy}
            onClick={async () => {
              if (
                !(await confirmDialog(ti('removeConfirm', { name: info.name }), { danger: true }))
              )
                return;
              void run(() => api().integrations.clear(info.id));
            }}
          >
            {info.id === 'youtube' ? ti('googleLogout') : ti('remove')}
          </Button>
        )}
        {info.helpUrl && (
          <Button variant="ghost" onClick={() => void api().app.openExternal(info.helpUrl!)}>
            {cli ? ti('install') : ti('howTo')}
          </Button>
        )}
      </div>
    </div>
  );
}

export function IntegrationsSection() {
  const [status, setStatus] = useState<IntegrationStatus[] | null>(null);
  useEffect(() => {
    void api()
      .integrations.status()
      .then(setStatus)
      .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)));
  }, []);
  const by = new Map((status ?? []).map((s) => [s.id, s]));
  return (
    <>
      <p className="dim small">{ti('intro')}</p>
      {INTEGRATIONS.filter((i) => !isOptionalIntegration(i)).map((i) => (
        <Card key={i.id} info={i} status={by.get(i.id)} onStatus={setStatus} />
      ))}
      <OptionalIntegrations status={status} onStatus={setStatus} />
      <p className="dim small">{ti('bots')}</p>
    </>
  );
}
