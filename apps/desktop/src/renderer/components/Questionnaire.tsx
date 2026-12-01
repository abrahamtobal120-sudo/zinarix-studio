import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { lang } from '../i18n';
import {
  recommend,
  saveProfile,
  USES,
  type AiWay,
  type Answers,
  type Help,
  type Level,
  type Look,
  type Use,
} from '../profile';
import { getState, setState, setTheme, toast, updatePrefs } from '../store';
import { Icon, type IconName } from './Icon';
import { ModalShell } from './ModalShell';
import { Button } from '../ui/Button';
import { radioKeyDown, StepProgress, useStepTitle } from './onbSteps';
import './questionnaire.css';

/**
 * Before the app is used for the first time: five quick questions, and Zinarix sets itself up
 * for that person (the panels they need in the bar, theme, how much the AI does alone, help).
 * Can be skipped, and repeated from Settings → Apariencia.
 */

const es = {
  label: 'Cuestionario de inicio',
  hello: 'Configuración inicial',
  helloLead:
    'Responde 5 preguntas rápidas y la app se acomoda a lo que haces: los paneles que vas a usar, el tema y cuánto te ayuda la IA.',
  q1: '¿Qué quieres hacer con Zinarix?',
  q1Hint: 'Elige todo lo que aplique.',
  q2: '¿Cuánta experiencia tienes programando?',
  q3: '¿Cómo quieres usar la IA?',
  q4: '¿Cuánto quieres que haga la IA sola?',
  q5: '¿Qué apariencia prefieres?',
  web: 'Páginas y apps web',
  mobile: 'Apps de celular',
  games: 'Videojuegos',
  hardware: 'Arduino y electrónica',
  arch3d: 'Arquitectura y diseño 3D (SketchUp)',
  print3d: 'CAD e impresión 3D',
  video: 'Video y redes sociales',
  graphics: 'Diseño gráfico y logos',
  data: 'Datos y notebooks',
  cloud: 'Servidores, Docker y nube',
  office: 'Correo y tareas de oficina',
  new: 'Nunca he programado',
  newHint: 'Explícame todo paso a paso.',
  some: 'Un poco',
  someHint: 'Sé lo básico.',
  pro: 'Soy profesional',
  proHint: 'Ve directo al grano.',
  local: 'Gratis en mi compu',
  localHint: 'Ollama / LM Studio, nada sale de la PC.',
  keys: 'Con mis claves de API',
  keysHint: 'OpenAI, Anthropic, Google, OpenRouter…',
  cli: 'Con mi suscripción',
  cliHint: 'Claude Code, Codex o Gemini CLI.',
  unsure: 'No sé todavía',
  unsureHint: 'Te ayudamos a elegir.',
  auto: 'Que lo haga todo',
  autoHint: 'Edita archivos sin preguntar (lo que sale de la PC sí pregunta).',
  ask: 'Que me pregunte antes',
  askHint: 'Apruebo cada cambio y comando.',
  chat: 'Solo platicar',
  chatHint: 'Responde, no toca mis archivos.',
  dark: 'Oscura',
  light: 'Clara',
  back: 'Atrás',
  next: 'Siguiente',
  skip: 'Saltar',
  start: 'Empezar',
  finish: 'Listo, armar mi app',
  pickOne: 'Elige al menos una opción.',
  done: 'Zinarix quedó listo para ti. Puedes repetir el cuestionario en Configuración.',
  stepOf: 'Paso {n} de {total}',
  picked: '{n} elegidas',
  sumTitle: 'Así quedará tu app',
  sumLead: 'Revisa el resumen. Todo se puede cambiar después en Configuración.',
  sumPanels: 'Paneles en tu barra',
  sumNoPanels: 'La barra queda sencilla: lo demás está en «Más».',
  sumOpens: 'Se abre primero',
  sumAi: 'La IA',
  sumHelp: 'Ayuda',
  sumLook: 'Tema',
  helpNew: 'Burbuja de ayuda, texto ajustado y explicaciones paso a paso',
  helpSome: 'Burbuja de ayuda y explicaciones normales',
  helpPro: 'Sin burbuja de ayuda, con minimapa',
};
const en: typeof es = {
  label: 'Getting started questionnaire',
  hello: 'Initial setup',
  helloLead:
    'Answer 5 quick questions and the app adapts to what you do: the panels you will use, the theme and how much the AI helps.',
  q1: 'What do you want to do with Zinarix?',
  q1Hint: 'Pick everything that applies.',
  q2: 'How much programming experience do you have?',
  q3: 'How do you want to use AI?',
  q4: 'How much should the AI do on its own?',
  q5: 'Which look do you prefer?',
  web: 'Websites and web apps',
  mobile: 'Phone apps',
  games: 'Video games',
  hardware: 'Arduino and electronics',
  arch3d: 'Architecture and 3D design (SketchUp)',
  print3d: 'CAD and 3D printing',
  video: 'Video and social media',
  graphics: 'Graphic design and logos',
  data: 'Data and notebooks',
  cloud: 'Servers, Docker and cloud',
  office: 'Mail and office tasks',
  new: 'I have never coded',
  newHint: 'Explain everything step by step.',
  some: 'A little',
  someHint: 'I know the basics.',
  pro: 'I am a professional',
  proHint: 'Get straight to the point.',
  local: 'Free on my computer',
  localHint: 'Ollama / LM Studio, nothing leaves the PC.',
  keys: 'With my API keys',
  keysHint: 'OpenAI, Anthropic, Google, OpenRouter…',
  cli: 'With my subscription',
  cliHint: 'Claude Code, Codex or Gemini CLI.',
  unsure: 'Not sure yet',
  unsureHint: 'We help you choose.',
  auto: 'Do everything',
  autoHint: 'Edits files without asking (what leaves the PC still asks).',
  ask: 'Ask me first',
  askHint: 'I approve every change and command.',
  chat: 'Just chat',
  chatHint: 'Answers, does not touch my files.',
  dark: 'Dark',
  light: 'Light',
  back: 'Back',
  next: 'Next',
  skip: 'Skip',
  start: 'Start',
  finish: 'Done, build my app',
  pickOne: 'Pick at least one option.',
  done: 'Zinarix is ready for you. You can repeat the questionnaire in Settings.',
  stepOf: 'Step {n} of {total}',
  picked: '{n} picked',
  sumTitle: 'This is how your app will look',
  sumLead: 'Check the summary. Everything can be changed later in Settings.',
  sumPanels: 'Panels in your bar',
  sumNoPanels: 'The bar stays simple: everything else is under “More”.',
  sumOpens: 'Opens first',
  sumAi: 'The AI',
  sumHelp: 'Help',
  sumLook: 'Theme',
  helpNew: 'Help bubble, word wrap and step by step explanations',
  helpSome: 'Help bubble and normal explanations',
  helpPro: 'No help bubble, minimap on',
};
type K = keyof typeof es;
const tq = (k: K) => (lang === 'en' ? en : es)[k];

/** Name and icon of each panel the questionnaire can pin (keys of Chrome.tsx useBarItems). */
const PANEL: Record<string, { icon: IconName; es: string; en: string }> = {
  browser: { icon: 'globe', es: 'Navegador', en: 'Browser' },
  design: { icon: 'palette', es: 'Edición', en: 'Design' },
  playground: { icon: 'beaker', es: 'Playground', en: 'Playground' },
  mobile: { icon: 'smartphone', es: 'Celular', en: 'Mobile' },
  games: { icon: 'gamepad', es: 'Juegos', en: 'Games' },
  studio3d: { icon: 'cube', es: 'Estudio 3D', en: '3D Studio' },
  hardware: { icon: 'cpu', es: 'Hardware', en: 'Hardware' },
  sketchup: { icon: 'home', es: 'SketchUp', en: 'SketchUp' },
  cad: { icon: 'compass', es: 'CAD', en: 'CAD' },
  video: { icon: 'film', es: 'Video', en: 'Video' },
  graphics: { icon: 'image', es: 'Gráficos', en: 'Graphics' },
  testing: { icon: 'beaker', es: 'Pruebas', en: 'Tests' },
  docker: { icon: 'package', es: 'Docker', en: 'Docker' },
  vercel: { icon: 'vercel', es: 'Vercel', en: 'Vercel' },
  supabase: { icon: 'supabase', es: 'Supabase', en: 'Supabase' },
  gcloud: { icon: 'cloud', es: 'Google Cloud', en: 'Google Cloud' },
  mail: { icon: 'mail', es: 'Correo', en: 'Mail' },
  automations: { icon: 'clock', es: 'Automatizaciones', en: 'Automations' },
};
const panelName = (k: string) => PANEL[k]?.[lang === 'en' ? 'en' : 'es'] ?? k;

function Summary({ a }: { a: Answers }) {
  const r = recommend(a);
  const help: K = a.level === 'new' ? 'helpNew' : a.level === 'pro' ? 'helpPro' : 'helpSome';
  const row = (label: K, value: ReactNode) => (
    <div className="quiz-sum-row">
      <span className="dim">{tq(label)}</span>
      <span>{value}</span>
    </div>
  );
  return (
    <div className="quiz-sum">
      <div className="quiz-sum-bar">
        <span className="dim">{tq('sumPanels')}</span>
        {r.pinned.length ? (
          <div className="quiz-sum-chips">
            {r.pinned.map((k) => (
              <span key={k} className={`quiz-chip${k === r.start ? ' first' : ''}`}>
                <Icon name={PANEL[k]?.icon ?? 'apps'} size={14} /> {panelName(k)}
              </span>
            ))}
          </div>
        ) : (
          <p className="dim">{tq('sumNoPanels')}</p>
        )}
      </div>
      {r.start && row('sumOpens', panelName(r.start))}
      {row('sumAi', tq(a.help))}
      {row('sumHelp', tq(help))}
      {row('sumLook', tq(a.look))}
    </div>
  );
}

const USE_ICON: Record<Use, IconName> = {
  web: 'globe',
  mobile: 'smartphone',
  games: 'gamepad',
  hardware: 'cpu',
  arch3d: 'home',
  print3d: 'compass',
  video: 'film',
  graphics: 'palette',
  data: 'chart',
  cloud: 'cloud',
  office: 'mail',
};

function Choice<T extends string>({
  options,
  value,
  onPick,
  labelledBy,
}: {
  options: { id: T; icon: IconName; hint?: K }[];
  value: T;
  onPick: (v: T) => void;
  /** id of the step title, which names the group. */
  labelledBy: string;
}) {
  return (
    <div className="quiz-cards" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <Button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          // One stop in the Tab order: the chosen card; the arrows move between them.
          tabIndex={value === o.id ? 0 : -1}
          className={`onb-card quiz-card${value === o.id ? ' on' : ''}`}
          start={<Icon name={o.icon} size={20} />}
          onClick={() => onPick(o.id)}
          onKeyDown={(e) => radioKeyDown(e, (i) => onPick(options[i]!.id))}
        >
          <b>{tq(o.id as K)}</b>
          {o.hint && <span>{tq(o.hint)}</span>}
        </Button>
      ))}
    </div>
  );
}

/** What the answers change in the app. */
async function apply(a: Answers, then: () => void): Promise<void> {
  const r = recommend(a);
  saveProfile({ answers: a, ...r, at: Date.now() });
  try {
    localStorage.setItem(
      'zs.chatMode',
      a.help === 'auto' ? 'auto' : a.help === 'ask' ? 'agent' : 'ask',
    );
    localStorage.setItem('zs.agentMode', a.help === 'chat' ? 'off' : 'on');
  } catch {
    // storage unavailable: the chat keeps its default mode
  }
  const theme = getState().settings.theme;
  const dark = theme !== 'light' && !theme.includes('light');
  if ((a.look === 'light') === dark) await setTheme(a.look).catch(() => undefined);
  await updatePrefs({
    helperBubble: a.level !== 'pro',
    minimap: a.level === 'pro',
    wordWrap: a.level === 'new',
  }).catch(() => undefined);
  if (r.start) setState({ sidebar: r.start as never });
  toast(tq('done'));
  then();
}

export function Questionnaire({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [uses, setUses] = useState<Use[]>([]);
  const [level, setLevel] = useState<Level>('some');
  const [ai, setAi] = useState<AiWay>('unsure');
  const [help, setHelp] = useState<Help>('ask');
  const [look, setLook] = useState<Look>('dark');
  const [busy, setBusy] = useState(false);
  const steps = 7;
  const uid = useId();
  const titleId = `${uid}-title`;
  const stepId = `${uid}-step`;
  const title = useStepTitle(step);
  /** Props of the title of each step: focus target, names the step's group, says the step. */
  const head = { ref: title, id: titleId, tabIndex: -1, 'aria-describedby': stepId } as const;
  const skip = () => {
    saveProfile({
      answers: { uses: [], level, ai, help, look },
      pinned: [],
      start: null,
      at: Date.now(),
    });
    onDone();
  };
  const toggle = (u: Use) => setUses((v) => (v.includes(u) ? v.filter((x) => x !== u) : [...v, u]));
  const next = () => {
    if (step === 1 && uses.length === 0) return toast(tq('pickOne'));
    if (step < steps - 1) return setStep(step + 1);
    setBusy(true);
    void apply({ uses, level, ai, help, look }, onDone).finally(() => setBusy(false));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || busy) return;
    // Enter on a focused button presses that button; anywhere else it goes on.
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    next();
  };
  return (
    <ModalShell
      onClose={skip}
      onBackdrop={null}
      backdropClassName="onboarding-backdrop"
      className="onboarding quiz"
      label={tq('label')}
    >
      <div className="quiz-wrap" onKeyDown={onKey}>
        <StepProgress
          id={stepId}
          step={step}
          total={steps}
          text={tq('stepOf')
            .replace('{n}', String(step + 1))
            .replace('{total}', String(steps))}
        />
        {step === 0 && (
          <div className="onb-step center">
            <img className="onb-logo" src="./logo.svg" alt="" />
            <h1 {...head}>{tq('hello')}</h1>
            <p className="onb-lead">{tq('helloLead')}</p>
          </div>
        )}
        {step === 1 && (
          <div className="onb-step">
            <h2 {...head}>{tq('q1')}</h2>
            <p className="dim">
              {tq('q1Hint')}
              {uses.length > 0 && (
                <span className="quiz-count">
                  {tq('picked').replace('{n}', String(uses.length))}
                </span>
              )}
            </p>
            <div className="quiz-uses" role="group" aria-labelledby={titleId}>
              {USES.map((u) => (
                <Button
                  key={u}
                  role="checkbox"
                  aria-checked={uses.includes(u)}
                  className={`quiz-use${uses.includes(u) ? ' on' : ''}`}
                  start={<Icon name={uses.includes(u) ? 'check' : USE_ICON[u]} size={16} />}
                  onClick={() => toggle(u)}
                >
                  {tq(u)}
                </Button>
              ))}
            </div>
          </div>
        )}
        {step === 2 && (
          <div className="onb-step">
            <h2 {...head}>{tq('q2')}</h2>
            <Choice
              labelledBy={titleId}
              value={level}
              onPick={setLevel}
              options={[
                { id: 'new', icon: 'lightbulb', hint: 'newHint' },
                { id: 'some', icon: 'code', hint: 'someHint' },
                { id: 'pro', icon: 'bolt', hint: 'proHint' },
              ]}
            />
          </div>
        )}
        {step === 3 && (
          <div className="onb-step">
            <h2 {...head}>{tq('q3')}</h2>
            <Choice
              labelledBy={titleId}
              value={ai}
              onPick={setAi}
              options={[
                { id: 'local', icon: 'cpu', hint: 'localHint' },
                { id: 'keys', icon: 'key', hint: 'keysHint' },
                { id: 'cli', icon: 'terminal', hint: 'cliHint' },
                { id: 'unsure', icon: 'info', hint: 'unsureHint' },
              ]}
            />
          </div>
        )}
        {step === 4 && (
          <div className="onb-step">
            <h2 {...head}>{tq('q4')}</h2>
            <Choice
              labelledBy={titleId}
              value={help}
              onPick={setHelp}
              options={[
                { id: 'auto', icon: 'agent', hint: 'autoHint' },
                { id: 'ask', icon: 'check', hint: 'askHint' },
                { id: 'chat', icon: 'message', hint: 'chatHint' },
              ]}
            />
          </div>
        )}
        {step === 5 && (
          <div className="onb-step">
            <h2 {...head}>{tq('q5')}</h2>
            <Choice
              labelledBy={titleId}
              value={look}
              onPick={setLook}
              options={[
                { id: 'dark', icon: 'moon' },
                { id: 'light', icon: 'sun' },
              ]}
            />
          </div>
        )}
        {step === 6 && (
          <div className="onb-step">
            <h2 {...head}>{tq('sumTitle')}</h2>
            <p className="dim">{tq('sumLead')}</p>
            <Summary a={{ uses, level, ai, help, look }} />
          </div>
        )}
        <div className="onb-nav">
          {step > 0 ? (
            <Button onClick={() => setStep(step - 1)}>{tq('back')}</Button>
          ) : (
            <Button variant="ghost" onClick={skip}>
              {tq('skip')}
            </Button>
          )}
          <Button variant="primary" loading={busy} onClick={next}>
            {step === 0 ? tq('start') : step === steps - 1 ? tq('finish') : tq('next')}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}
