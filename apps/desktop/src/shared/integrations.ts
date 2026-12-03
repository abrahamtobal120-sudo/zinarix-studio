/**
 * Integraciones: services the agent reaches with the user's own keys (Sentry, Linear, Jira,
 * Cloudflare, Netlify, Stripe in test mode, Figma, Thingiverse, itch.io, Steam). Pure data
 * shared by the main process (where the keys are kept) and Settings → Integraciones.
 *
 * Services that use a CLI login instead of a key (GitHub with gh, Firebase, EAS, kubectl,
 * KiCad) are listed too, without fields, so Settings can say how to sign in.
 *
 * The optional services (AWS, Neon, Slack, Notion… see OPTIONAL_INTEGRATIONS) start off:
 * the agent does not see their tools until the user turns them on and connects them.
 */

export type IntegrationId =
  | 'sentry'
  | 'linear'
  | 'jira'
  | 'cloudflare'
  | 'netlify'
  | 'stripe'
  | 'figma'
  | 'thingiverse'
  | 'itch'
  | 'steam'
  | 'github'
  | 'firebase'
  | 'eas'
  | 'kubernetes'
  | 'kicad'
  | 'youtube'
  | OptionalIntegrationId;

/** The optional integrations: off until the user turns them on in Settings. */
export type OptionalIntegrationId =
  | 'aws'
  | 'neon'
  | 'planetscale'
  | 'turso'
  | 'railway'
  | 'fly'
  | 'render'
  | 'notion'
  | 'slack'
  | 'discord'
  | 'appstore'
  | 'googleplay'
  | 'posthog'
  | 'plausible'
  | 'resend'
  | 'postmark'
  | 'upstash'
  | 'tiktok'
  | 'instagram'
  | 'printables'
  | 'sketchfab'
  | 'freesound'
  | 'pixabay'
  | 'homeassistant'
  | 'bambu'
  | 'jlcpcb'
  | 'mercadopago'
  | 'mercadolibre'
  | 'sheets'
  | 'airtable'
  | 'searxng'
  | 'brave'
  | 'tavily'
  | 'exa'
  | 'aisearch';

export type IntegrationCategory =
  | 'nube'
  | 'bd'
  | 'despliegue'
  | 'docs'
  | 'avisos'
  | 'tiendas'
  | 'analitica'
  | 'correo'
  | 'datos'
  | 'video'
  | '3d'
  | 'hardware'
  | 'negocio'
  | 'busqueda';

export interface IntegrationField {
  key: string;
  label: string;
  /** Kept only in the system keychain, never shown again (only "••••"). */
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
}

export interface IntegrationInfo {
  id: IntegrationId;
  name: string;
  /** One line: what Zinarix does with it. */
  about: string;
  /** Where the user makes the key (or how to sign in). */
  help: string;
  helpUrl?: string;
  /** Empty: the service uses a CLI login or Google sign-in, nothing is typed here. */
  fields: IntegrationField[];
  /** Group in Settings → Integraciones (the first services have none: "Desarrollo"). */
  category?: IntegrationCategory;
  /**
   * false: the service starts off and the agent does not see its tools until the user turns
   * it on (the switch is kept in the user's settings, never in the keychain). Missing = on.
   */
  enabledByDefault?: boolean;
  /** The agent's tools of the service: reads run without asking, writes ask every time. */
  tools?: { read: string[]; write: string[] };
  /** On / off options of the service (kept with the switch, in the user's settings). */
  options?: { key: string; label: string }[];
}

/** Settings → Integraciones: the groups, in this order. */
export const INTEGRATION_CATEGORIES: readonly {
  id: IntegrationCategory;
  es: string;
  en: string;
}[] = [
  { id: 'nube', es: 'Nube', en: 'Cloud' },
  { id: 'bd', es: 'Bases de datos', en: 'Databases' },
  { id: 'despliegue', es: 'Despliegue', en: 'Deployment' },
  { id: 'docs', es: 'Documentos', en: 'Docs' },
  { id: 'avisos', es: 'Avisos', en: 'Notifications' },
  { id: 'tiendas', es: 'Tiendas de apps', en: 'App stores' },
  { id: 'analitica', es: 'Analítica', en: 'Analytics' },
  { id: 'correo', es: 'Correo', en: 'Email' },
  { id: 'datos', es: 'Datos y hojas', en: 'Data and sheets' },
  { id: 'video', es: 'Video y medios', en: 'Video and media' },
  { id: '3d', es: '3D', en: '3D' },
  { id: 'hardware', es: 'Hardware y casa', en: 'Hardware and home' },
  { id: 'negocio', es: 'Negocio', en: 'Business' },
  { id: 'busqueda', es: 'Búsqueda web', en: 'Web search' },
];

const OPTIONAL_INTEGRATIONS: IntegrationInfo[] = [
  {
    id: 'aws',
    name: 'AWS',
    category: 'nube',
    enabledByDefault: false,
    about:
      'S3, Lambda, CloudWatch Logs y ECS con la CLI aws y tu perfil. Subir a S3 e invocar Lambda piden aprobación.',
    help: 'Instala la CLI de AWS y configura tu perfil una vez en la terminal: aws configure (o aws configure sso). Zinarix no guarda llaves de AWS: usa las de la CLI. Aquí solo eliges el perfil y la región.',
    helpUrl: 'https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html',
    fields: [
      { key: 'profile', label: 'Perfil de la CLI', optional: true, placeholder: 'default' },
      { key: 'region', label: 'Región', optional: true, placeholder: 'us-east-1' },
    ],
    tools: {
      read: ['aws_s3_list', 'aws_lambda_list', 'aws_logs', 'aws_ecs_services'],
      write: ['aws_s3_upload', 'aws_lambda_invoke'],
    },
  },
  {
    id: 'neon',
    name: 'Neon',
    category: 'bd',
    enabledByDefault: false,
    about: 'Proyectos y ramas de Postgres en Neon, crear o borrar ramas y correr SQL.',
    help: 'Neon → Account settings → API keys → Create new API key. Copia la llave (solo se muestra una vez).',
    helpUrl: 'https://console.neon.tech/app/settings/api-keys',
    fields: [{ key: 'token', label: 'API key', secret: true, placeholder: 'napi_…' }],
    tools: {
      read: ['neon_projects', 'neon_branches', 'neon_query'],
      write: ['neon_create_branch', 'neon_delete_branch', 'neon_execute'],
    },
  },
  {
    id: 'planetscale',
    name: 'PlanetScale',
    category: 'bd',
    enabledByDefault: false,
    about:
      'Bases, ramas y solicitudes de despliegue (deploy requests) de PlanetScale. Solo lectura.',
    help: 'PlanetScale → tu organización → Settings → Service tokens → New service token. Dale permisos de lectura de bases, ramas y deploy requests. Copia el ID y el token.',
    helpUrl: 'https://planetscale.com/docs/concepts/service-tokens',
    fields: [
      { key: 'org', label: 'Organización', placeholder: 'mi-org' },
      { key: 'tokenId', label: 'ID del service token' },
      { key: 'token', label: 'Service token', secret: true, placeholder: 'pscale_tkn_…' },
    ],
    tools: {
      read: ['planetscale_databases', 'planetscale_branches', 'planetscale_deploy_requests'],
      write: [],
    },
  },
  {
    id: 'turso',
    name: 'Turso',
    category: 'bd',
    enabledByDefault: false,
    about: 'Bases de Turso (libSQL) y SQL. Las consultas usan un token de solo lectura.',
    help: 'En la terminal: turso auth api-tokens mint zinarix (o Turso → Settings → API Tokens). Pon también el nombre de tu organización (turso org list).',
    helpUrl: 'https://docs.turso.tech/api-reference/authentication',
    fields: [
      { key: 'org', label: 'Organización', placeholder: 'mi-usuario' },
      { key: 'token', label: 'Platform API token', secret: true },
    ],
    tools: { read: ['turso_databases', 'turso_query'], write: ['turso_execute'] },
  },
  {
    id: 'railway',
    name: 'Railway',
    category: 'despliegue',
    enabledByDefault: false,
    about: 'Proyectos, despliegues y logs de Railway; volver a desplegar pide aprobación.',
    help: 'Railway → Account Settings → Tokens → Create token (déjalo sin equipo para ver todos tus proyectos).',
    helpUrl: 'https://railway.com/account/tokens',
    fields: [{ key: 'token', label: 'Account token', secret: true }],
    tools: {
      read: ['railway_projects', 'railway_deployments', 'railway_logs'],
      write: ['railway_redeploy'],
    },
  },
  {
    id: 'fly',
    name: 'Fly.io',
    category: 'despliegue',
    enabledByDefault: false,
    about: 'Apps, máquinas y logs de Fly.io con flyctl; reiniciar pide aprobación.',
    help: 'Instala flyctl y entra una vez en la terminal: fly auth login. El token es opcional (fly tokens create org) si no quieres usar la sesión de flyctl.',
    helpUrl: 'https://fly.io/docs/flyctl/install/',
    fields: [
      {
        key: 'token',
        label: 'Token (opcional)',
        secret: true,
        optional: true,
        placeholder: 'FlyV1 …',
      },
    ],
    tools: { read: ['fly_apps', 'fly_machines', 'fly_logs'], write: ['fly_restart'] },
  },
  {
    id: 'render',
    name: 'Render',
    category: 'despliegue',
    enabledByDefault: false,
    about: 'Servicios, despliegues y logs de Render; volver a desplegar pide aprobación.',
    help: 'Render → Account Settings → API Keys → Create API Key.',
    helpUrl: 'https://dashboard.render.com/u/settings#api-keys',
    fields: [{ key: 'token', label: 'API key', secret: true, placeholder: 'rnd_…' }],
    tools: {
      read: ['onrender_services', 'onrender_deploys', 'onrender_logs'],
      write: ['onrender_deploy'],
    },
  },
  {
    id: 'notion',
    name: 'Notion',
    category: 'docs',
    enabledByDefault: false,
    about: 'Busca y lee páginas de Notion; crear páginas o agregar bloques pide aprobación.',
    help: 'Notion → Settings → Connections → Develop or manage integrations → New integration (interna). Copia el "Internal Integration Secret" y, en cada página que quieras usar, menú ··· → Connections → agrega tu integración.',
    helpUrl: 'https://www.notion.so/profile/integrations',
    fields: [
      { key: 'token', label: 'Internal Integration Secret', secret: true, placeholder: 'ntn_…' },
    ],
    tools: {
      read: ['notion_search', 'notion_read'],
      write: ['notion_create_page', 'notion_append'],
    },
  },
  {
    id: 'slack',
    name: 'Slack (webhook)',
    category: 'avisos',
    enabledByDefault: false,
    about:
      'Manda avisos a un canal de Slack. Opcional: avisar cuando el agente termine o falle un build.',
    help: 'Slack → api.slack.com/apps → Create New App → Incoming Webhooks → actívalo → Add New Webhook to Workspace → elige el canal y copia la URL (https://hooks.slack.com/services/…).',
    helpUrl: 'https://api.slack.com/messaging/webhooks',
    fields: [
      {
        key: 'webhook',
        label: 'URL del webhook',
        secret: true,
        placeholder: 'https://hooks.slack.com/services/…',
      },
    ],
    options: [{ key: 'notifyAgent', label: 'Avisar cuando el agente termine o falle un build' }],
    tools: { read: [], write: ['notify_slack'] },
  },
  {
    id: 'discord',
    name: 'Discord (webhook)',
    category: 'avisos',
    enabledByDefault: false,
    about:
      'Manda avisos a un canal de Discord. Opcional: avisar cuando el agente termine o falle un build.',
    help: 'Discord → ajustes del canal → Integraciones → Webhooks → Nuevo webhook → Copiar URL del webhook.',
    helpUrl: 'https://support.discord.com/hc/es/articles/228383668',
    fields: [
      {
        key: 'webhook',
        label: 'URL del webhook',
        secret: true,
        placeholder: 'https://discord.com/api/webhooks/…',
      },
    ],
    options: [{ key: 'notifyAgent', label: 'Avisar cuando el agente termine o falle un build' }],
    tools: { read: [], write: ['notify_discord'] },
  },
  {
    id: 'appstore',
    name: 'App Store Connect',
    category: 'tiendas',
    enabledByDefault: false,
    about:
      'Tus apps de iOS: versiones y estado de revisión, reseñas y diagnósticos (cuelgues y arranques lentos). Solo lectura.',
    help: 'App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → "+" (rol Developer o App Manager). Descarga el .p8 (solo se puede una vez), y copia el Issuer ID y el Key ID. Pega aquí el contenido del .p8.',
    helpUrl: 'https://appstoreconnect.apple.com/access/integrations/api',
    fields: [
      { key: 'issuer', label: 'Issuer ID', placeholder: '57246542-96fe-1a63-e053-0824d011072a' },
      { key: 'keyId', label: 'Key ID', placeholder: '2X9R4HXF34' },
      {
        key: 'p8',
        label: 'Llave .p8 (contenido)',
        secret: true,
        placeholder: '-----BEGIN PRIVATE KEY-----…',
      },
    ],
    tools: {
      read: ['appstore_apps', 'appstore_versions', 'appstore_reviews', 'appstore_diagnostics'],
      write: [],
    },
  },
  {
    id: 'googleplay',
    name: 'Google Play Console',
    category: 'tiendas',
    enabledByDefault: false,
    about:
      'Reseñas y estado de las versiones (tracks) de tu app Android; contestar una reseña pide aprobación.',
    help: 'Google Cloud → IAM → Cuentas de servicio → crea una y descarga su llave JSON; activa la "Google Play Android Developer API". Luego Play Console → Usuarios y permisos → Invitar usuario con el correo de la cuenta de servicio (permisos: ver información de la app y responder reseñas). Pega aquí el JSON completo.',
    helpUrl: 'https://developers.google.com/android-publisher/getting_started',
    fields: [
      {
        key: 'package',
        label: 'Paquete por defecto',
        optional: true,
        placeholder: 'com.miempresa.app',
      },
      {
        key: 'serviceAccount',
        label: 'JSON de la cuenta de servicio',
        secret: true,
        placeholder: '{"type":"service_account",…}',
      },
    ],
    tools: { read: ['play_reviews', 'play_tracks'], write: ['play_reply'] },
  },
  {
    id: 'posthog',
    name: 'PostHog',
    category: 'analitica',
    enabledByDefault: false,
    about: 'Eventos y pantallas más usadas y feature flags de PostHog. Solo lectura.',
    help: 'PostHog → Settings → Personal API keys → Create personal API key (alcance: query:read y feature_flag:read). El ID del proyecto está en Settings → Project. La región: https://us.posthog.com o https://eu.posthog.com.',
    helpUrl: 'https://us.posthog.com/settings/user-api-keys',
    fields: [
      { key: 'token', label: 'Personal API key', secret: true, placeholder: 'phx_…' },
      { key: 'project', label: 'ID del proyecto', placeholder: '12345' },
      {
        key: 'url',
        label: 'Dirección (región o propia)',
        optional: true,
        placeholder: 'https://us.posthog.com',
      },
    ],
    tools: { read: ['posthog_top_events', 'posthog_top_screens', 'posthog_flags'], write: [] },
  },
  {
    id: 'plausible',
    name: 'Plausible',
    category: 'analitica',
    enabledByDefault: false,
    about: 'Visitas y páginas principales de tu sitio en Plausible. Solo lectura.',
    help: 'Plausible → tu cuenta → API Keys → New API key (tipo Stats API). El sitio es el dominio tal como aparece en Plausible.',
    helpUrl: 'https://plausible.io/settings/api-keys',
    fields: [
      { key: 'token', label: 'Stats API key', secret: true },
      { key: 'site', label: 'Sitio (dominio)', placeholder: 'misitio.com' },
      {
        key: 'url',
        label: 'Dirección (solo si es Plausible propio)',
        optional: true,
        placeholder: 'https://plausible.io',
      },
    ],
    tools: { read: ['plausible_stats'], write: [] },
  },
  {
    id: 'resend',
    name: 'Resend',
    category: 'correo',
    enabledByDefault: false,
    about: 'Manda un correo de prueba (con aprobación) y muestra los últimos envíos de Resend.',
    help: 'Resend → API Keys → Create API Key (permiso Full access, para poder listar los envíos). El remitente debe ser de un dominio verificado, o onboarding@resend.dev para pruebas a tu propio correo.',
    helpUrl: 'https://resend.com/api-keys',
    fields: [
      { key: 'token', label: 'API key', secret: true, placeholder: 're_…' },
      {
        key: 'from',
        label: 'Remitente',
        optional: true,
        placeholder: 'Pruebas <onboarding@resend.dev>',
      },
    ],
    tools: { read: ['resend_emails'], write: ['resend_send_test'] },
  },
  {
    id: 'postmark',
    name: 'Postmark',
    category: 'correo',
    enabledByDefault: false,
    about: 'Manda un correo de prueba (con aprobación) y muestra los últimos envíos de Postmark.',
    help: 'Postmark → Servers → tu servidor → API Tokens → copia el Server API token. El remitente debe ser una firma o dominio verificado en Postmark.',
    helpUrl: 'https://account.postmarkapp.com/servers',
    fields: [
      { key: 'token', label: 'Server API token', secret: true },
      { key: 'from', label: 'Remitente verificado', placeholder: 'avisos@misitio.com' },
    ],
    tools: { read: ['postmark_emails'], write: ['postmark_send_test'] },
  },
  {
    id: 'upstash',
    name: 'Upstash Redis',
    category: 'bd',
    enabledByDefault: false,
    about: 'Lista y lee llaves de Upstash Redis por REST; borrar pide aprobación.',
    help: 'Upstash → tu base Redis → pestaña "REST API": copia UPSTASH_REDIS_REST_URL y UPSTASH_REDIS_REST_TOKEN.',
    helpUrl: 'https://console.upstash.com/redis',
    fields: [
      { key: 'url', label: 'REST URL', placeholder: 'https://xxxx.upstash.io' },
      { key: 'token', label: 'REST token', secret: true },
    ],
    tools: { read: ['upstash_keys', 'upstash_get'], write: ['upstash_delete'] },
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    category: 'video',
    enabledByDefault: false,
    about:
      'Prepara la subida de un video del proyecto: abre TikTok Studio en tu navegador y te muestra el archivo.',
    help: 'La API de publicación de TikTok (Content Posting API) solo deja publicar en público a apps que pasaron la auditoría de TikTok; sin ella los videos quedan privados. Por eso Zinarix abre la página de subida de TikTok Studio en tu navegador y te muestra el archivo listo para arrastrarlo. No hace falta llave.',
    helpUrl: 'https://developers.tiktok.com/doc/content-posting-api-get-started',
    fields: [],
    tools: { read: [], write: ['tiktok_upload'] },
  },
  {
    id: 'instagram',
    name: 'Instagram (Meta Graph)',
    category: 'video',
    enabledByDefault: false,
    about:
      'Publica un Reel con la API de Meta (con aprobación). Sin token, abre Instagram en tu navegador con el archivo listo.',
    help: 'Necesitas una cuenta de Instagram profesional (Empresa o Creador) vinculada a una página de Facebook, y una app en developers.facebook.com con el permiso instagram_content_publish. En el Graph API Explorer genera un token de usuario con instagram_basic, instagram_content_publish y pages_show_list, y copia el ID de tu cuenta de Instagram (me/accounts → instagram_business_account). Para cuentas que no son tuyas, Meta pide revisión de la app. Si dejas esto vacío, Zinarix abre Instagram en el navegador para que lo subas tú.',
    helpUrl: 'https://developers.facebook.com/docs/instagram-platform/content-publishing',
    fields: [
      {
        key: 'igUser',
        label: 'ID de la cuenta de Instagram',
        optional: true,
        placeholder: '17841400000000000',
      },
      { key: 'token', label: 'Token de acceso', secret: true, optional: true, placeholder: 'EAA…' },
    ],
    tools: { read: [], write: ['instagram_publish_reel'] },
  },
  {
    id: 'printables',
    name: 'Printables / MakerWorld',
    category: '3d',
    enabledByDefault: false,
    about:
      'Prepara la publicación de un modelo 3D: abre la página de subida y te muestra el archivo listo.',
    help: 'Printables y MakerWorld no tienen una API pública para subir modelos, así que Zinarix no la inventa: abre su página de subida en tu navegador (con tu sesión) y te muestra el archivo en el explorador para arrastrarlo. No hace falta llave.',
    helpUrl: 'https://www.printables.com/',
    fields: [],
    tools: { read: [], write: ['printables_upload'] },
  },
  {
    id: 'sketchfab',
    name: 'Sketchfab',
    category: '3d',
    enabledByDefault: false,
    about:
      'Sube un .glb, .gltf, .blend, .fbx, .obj o .stl a Sketchfab con título y etiquetas (con aprobación).',
    help: 'Sketchfab → Settings → Password & API → copia tu API token.',
    helpUrl: 'https://sketchfab.com/settings/password',
    fields: [{ key: 'token', label: 'API token', secret: true }],
    tools: { read: ['sketchfab_models'], write: ['sketchfab_upload'] },
  },
  {
    id: 'freesound',
    name: 'Freesound',
    category: 'video',
    enabledByDefault: false,
    about:
      'Busca efectos y música libres en Freesound y los baja a media/ con su licencia y autor en un .txt al lado.',
    help: 'Freesound → freesound.org/apiv2/apply → crea credenciales y copia la "Client secret/Api key". Con esa llave se baja la vista previa en MP3 de alta calidad; el archivo original pide OAuth y no se usa.',
    helpUrl: 'https://freesound.org/apiv2/apply/',
    fields: [{ key: 'token', label: 'API key', secret: true }],
    tools: { read: ['freesound_search'], write: ['freesound_download'] },
  },
  {
    id: 'pixabay',
    name: 'Pixabay',
    category: 'video',
    enabledByDefault: false,
    about:
      'Busca imágenes y videos libres en Pixabay y los baja a media/ con su licencia y autor en un .txt al lado.',
    help: 'Entra a pixabay.com/api/docs con tu cuenta: tu API key aparece en la sección "Parameters". La API de Pixabay no incluye la música (solo imágenes y videos).',
    helpUrl: 'https://pixabay.com/api/docs/',
    fields: [{ key: 'token', label: 'API key', secret: true }],
    tools: { read: ['pixabay_search'], write: ['pixabay_download'] },
  },
  {
    id: 'homeassistant',
    name: 'Home Assistant',
    category: 'hardware',
    enabledByDefault: false,
    about:
      'Lista entidades y lee su estado; llamar un servicio (prender una luz, abrir algo) pide aprobación.',
    help: 'Home Assistant → tu perfil (abajo a la izquierda) → pestaña Seguridad → Tokens de acceso de larga duración → Crear token. La dirección es la de tu Home Assistant, p. ej. http://homeassistant.local:8123.',
    helpUrl: 'https://www.home-assistant.io/docs/authentication/#your-account-profile',
    fields: [
      { key: 'address', label: 'Dirección', placeholder: 'http://homeassistant.local:8123' },
      { key: 'token', label: 'Token de larga duración', secret: true },
    ],
    tools: { read: ['ha_entities', 'ha_state'], write: ['ha_call_service'] },
  },
  {
    id: 'bambu',
    name: 'Bambu Lab (red local)',
    category: 'hardware',
    enabledByDefault: false,
    about:
      'Estado, progreso y temperaturas de tu impresora Bambu por la red local; mandar, pausar o cancelar pide aprobación cada vez.',
    help: 'En la pantalla de la impresora: Ajustes → WLAN/Red: copia la IP y el código de acceso (Access Code); el número de serie está en Ajustes → Dispositivo. Desde el firmware de 2025 las apps de terceros solo controlan la impresora con el "Modo solo LAN" y el "Modo desarrollador" activados.',
    helpUrl: 'https://wiki.bambulab.com/en/knowledge-sharing/enable-lan-mode',
    fields: [
      { key: 'host', label: 'IP de la impresora', placeholder: '192.168.1.50' },
      { key: 'serial', label: 'Número de serie', placeholder: '01P00A000000000' },
      { key: 'code', label: 'Código de acceso', secret: true, placeholder: '12345678' },
    ],
    tools: { read: ['bambu_status'], write: ['bambu_send', 'bambu_control'] },
  },
  {
    id: 'jlcpcb',
    name: 'JLCPCB',
    category: 'hardware',
    enabledByDefault: false,
    about:
      'Exporta los Gerber de tu placa de KiCad en un .zip y abre la página de cotización de JLCPCB.',
    help: 'JLCPCB no tiene una API pública para pedidos, así que Zinarix no la inventa: exporta los Gerber y el taladrado con kicad-cli (necesitas KiCad 8 o 9), los junta en un .zip y abre la cotización en tu navegador para que lo subas. No hace falta llave.',
    helpUrl: 'https://cart.jlcpcb.com/quote',
    fields: [],
    tools: { read: [], write: ['jlcpcb_order'] },
  },
  {
    id: 'mercadopago',
    name: 'Mercado Pago (prueba)',
    category: 'negocio',
    enabledByDefault: false,
    about:
      'Crea preferencias de pago de prueba y muestra los pagos. Solo acepta credenciales de prueba.',
    help: 'Mercado Pago Developers → Tus integraciones → tu aplicación → Credenciales de prueba → copia el Access Token (empieza con TEST-). Las credenciales de producción (APP_USR-) se rechazan porque moverían dinero real.',
    helpUrl: 'https://www.mercadopago.com.mx/developers/panel/app',
    fields: [
      { key: 'token', label: 'Access token de prueba', secret: true, placeholder: 'TEST-…' },
    ],
    tools: { read: ['mercadopago_payments'], write: ['mercadopago_test_preference'] },
  },
  {
    id: 'mercadolibre',
    name: 'Mercado Libre',
    category: 'negocio',
    enabledByDefault: false,
    about:
      'Tus publicaciones, preguntas y pedidos de Mercado Libre; contestar una pregunta pide aprobación.',
    help: 'Mercado Libre Developers → Crear aplicación (permisos de lectura y de preguntas; activa PKCE). Pon como Redirect URI una dirección https tuya, p. ej. https://zinarix-studio.vercel.app/. Copia aquí el Client ID y el Client Secret, guarda, pulsa "Iniciar sesión" y, cuando Mercado Libre te mande a tu Redirect URI, pega esa dirección completa en "Dirección de regreso".',
    helpUrl: 'https://developers.mercadolibre.com.mx/devcenter',
    fields: [
      { key: 'clientId', label: 'Client ID (App ID)', placeholder: '1234567890123456' },
      { key: 'clientSecret', label: 'Client Secret', secret: true },
      { key: 'redirect', label: 'Redirect URI', placeholder: 'https://zinarix-studio.vercel.app/' },
      {
        key: 'site',
        label: 'País (sitio)',
        optional: true,
        placeholder: 'MLM (México), MLA, MLB, MCO, MLC…',
      },
    ],
    tools: {
      read: ['mercadolibre_items', 'mercadolibre_questions', 'mercadolibre_orders'],
      write: ['mercadolibre_answer'],
    },
  },
  {
    id: 'sheets',
    name: 'Google Sheets',
    category: 'datos',
    enabledByDefault: false,
    about: 'Lee rangos de tus hojas de cálculo; escribir un rango pide aprobación.',
    help: 'Usa el mismo inicio de sesión con Google que Correo y Google Cloud: pulsa "Iniciar sesión con Google" aquí y acepta el permiso de Hojas de cálculo.',
    helpUrl: 'https://developers.google.com/sheets/api',
    fields: [],
    tools: { read: ['sheets_read'], write: ['sheets_write'] },
  },
  // Fase 2.5a: the services of web_search (one tool for all of them, see shared/webSearch.ts).
  {
    id: 'searxng',
    name: 'SearXNG (el tuyo)',
    category: 'busqueda',
    enabledByDefault: false,
    about:
      'Búsqueda web gratis con tu propio SearXNG. Es la única que funciona en el modo 100 % local.',
    help: 'Levanta SearXNG (p. ej. docker run -p 8888:8080 searxng/searxng) y en su settings.yml agrega json a search → formats. Pon aquí su dirección, p. ej. http://localhost:8888',
    helpUrl: 'https://docs.searxng.org/admin/installation-docker.html',
    fields: [
      { key: 'address', label: 'Dirección de tu SearXNG', placeholder: 'http://localhost:8888' },
    ],
    tools: { read: ['web_search'], write: [] },
    options: [{ key: 'first', label: 'Usar este buscador primero' }],
  },
  {
    id: 'brave',
    name: 'Brave Search',
    category: 'busqueda',
    enabledByDefault: false,
    about: 'Búsqueda web con el índice propio de Brave (tiene un plan gratis con límite al mes).',
    help: 'Brave Search API → Subscriptions (elige el plan Free o Base) → API Keys → Add API key.',
    helpUrl: 'https://api-dashboard.search.brave.com/app/keys',
    fields: [{ key: 'token', label: 'API key', secret: true, placeholder: 'BSA…' }],
    tools: { read: ['web_search'], write: [] },
    options: [{ key: 'first', label: 'Usar este buscador primero' }],
  },
  {
    id: 'tavily',
    name: 'Tavily',
    category: 'busqueda',
    enabledByDefault: false,
    about: 'Búsqueda web pensada para agentes: resultados con el texto útil de cada página.',
    help: 'Tavily → crea una cuenta (trae créditos gratis cada mes) → API Keys → copia la llave.',
    helpUrl: 'https://app.tavily.com/home',
    fields: [{ key: 'token', label: 'API key', secret: true, placeholder: 'tvly-…' }],
    tools: { read: ['web_search'], write: [] },
    options: [{ key: 'first', label: 'Usar este buscador primero' }],
  },
  {
    id: 'exa',
    name: 'Exa',
    category: 'busqueda',
    enabledByDefault: false,
    about: 'Búsqueda web por significado, buena para documentación, artículos y código.',
    help: 'Exa → Dashboard → API Keys → Create key.',
    helpUrl: 'https://dashboard.exa.ai/api-keys',
    fields: [{ key: 'token', label: 'API key', secret: true }],
    tools: { read: ['web_search'], write: [] },
    options: [{ key: 'first', label: 'Usar este buscador primero' }],
  },
  {
    id: 'aisearch',
    name: 'Buscador de tu proveedor de IA',
    category: 'busqueda',
    enabledByDefault: false,
    about:
      'Busca con Perplexity, Gemini (Google Search) u OpenAI (web search) usando la clave que ya tienes para chatear. Cada búsqueda se cobra en tu cuenta de ese proveedor.',
    help: 'No pide otra clave: usa la de Perplexity, Google Gemini u OpenAI que conectaste en Modelos. Si tienes varias, elige cuál (perplexity, gemini u openai); vacío = la primera que encuentre en ese orden.',
    fields: [
      {
        key: 'provider',
        label: 'Proveedor',
        optional: true,
        placeholder: 'perplexity, gemini u openai',
      },
      {
        key: 'model',
        label: 'Modelo (solo Gemini y OpenAI)',
        optional: true,
        placeholder: 'gemini-2.5-flash / gpt-4.1-mini',
      },
    ],
    tools: { read: ['web_search'], write: [] },
    options: [{ key: 'first', label: 'Usar este buscador primero' }],
  },
  {
    id: 'airtable',
    name: 'Airtable',
    category: 'datos',
    enabledByDefault: false,
    about: 'Bases, tablas y registros de Airtable; crear o editar registros pide aprobación.',
    help: 'Airtable → Builder hub → Personal access tokens → Create token (alcances: data.records:read, data.records:write, schema.bases:read) y elige las bases.',
    helpUrl: 'https://airtable.com/create/tokens',
    fields: [{ key: 'token', label: 'Personal access token', secret: true, placeholder: 'pat…' }],
    tools: {
      read: ['airtable_bases', 'airtable_tables', 'airtable_records'],
      write: ['airtable_create', 'airtable_update'],
    },
  },
];

export const INTEGRATIONS: readonly IntegrationInfo[] = [
  {
    id: 'sentry',
    name: 'Sentry',
    about: 'Lee los errores de producción con su traza y propone el arreglo.',
    help: 'Sentry → Settings → Auth Tokens → Create New Token (permisos: project:read, event:read, event:write para resolver).',
    helpUrl: 'https://sentry.io/settings/account/api/auth-tokens/',
    fields: [
      { key: 'token', label: 'Auth token', secret: true, placeholder: 'sntrys_…' },
      { key: 'org', label: 'Organización (slug)', placeholder: 'mi-empresa' },
      {
        key: 'url',
        label: 'URL (solo si es Sentry propio)',
        optional: true,
        placeholder: 'https://sentry.io',
      },
    ],
  },
  {
    id: 'github',
    name: 'GitHub Issues',
    about: 'Toma un issue, crea la rama, lo resuelve y abre el PR enlazado.',
    help: 'Usa tu sesión de gh. Si no la tienes, en la terminal: gh auth login',
    helpUrl: 'https://cli.github.com/',
    fields: [],
  },
  {
    id: 'linear',
    name: 'Linear',
    about: 'Issues de Linear: leer, comentar, cambiar estado y trabajar en ellos.',
    help: 'Linear → Settings → Security & access → Personal API keys → New API key.',
    helpUrl: 'https://linear.app/settings/account/security',
    fields: [{ key: 'token', label: 'API key', secret: true, placeholder: 'lin_api_…' }],
  },
  {
    id: 'jira',
    name: 'Jira',
    about: 'Issues de Jira Cloud: buscar con JQL, leer, comentar y cambiar estado.',
    help: 'Atlassian → Cuenta → Seguridad → Crear token de API.',
    helpUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    fields: [
      { key: 'site', label: 'Sitio', placeholder: 'https://mi-empresa.atlassian.net' },
      { key: 'email', label: 'Correo de la cuenta', placeholder: 'tu@correo.com' },
      { key: 'token', label: 'Token de API', secret: true },
    ],
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    about: 'Workers, Pages, R2 y DNS: ver, desplegar y cambiar registros.',
    help: 'Cloudflare → My Profile → API Tokens → Create Token (Workers, Pages, R2 y DNS de las zonas que quieras).',
    helpUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    fields: [
      { key: 'token', label: 'API token', secret: true },
      {
        key: 'account',
        label: 'Account ID (opcional, se detecta)',
        optional: true,
        placeholder: '32 caracteres',
      },
    ],
  },
  {
    id: 'netlify',
    name: 'Netlify',
    about: 'Sitios, despliegues, logs de compilación y volver a una versión anterior.',
    help: 'Netlify → User settings → Applications → Personal access tokens → New access token.',
    helpUrl: 'https://app.netlify.com/user/applications#personal-access-tokens',
    fields: [{ key: 'token', label: 'Access token', secret: true }],
  },
  {
    id: 'stripe',
    name: 'Stripe (modo de prueba)',
    about: 'Productos, precios, webhooks y pagos de prueba. Solo acepta claves de prueba.',
    help: 'Stripe → Developers → API keys, con "Test mode" encendido. Copia la Secret key (sk_test_…).',
    helpUrl: 'https://dashboard.stripe.com/test/apikeys',
    fields: [
      { key: 'token', label: 'Secret key de prueba', secret: true, placeholder: 'sk_test_…' },
    ],
  },
  {
    id: 'figma',
    name: 'Figma',
    about: 'Lee un frame (estructura, estilos, imagen) y genera el componente.',
    help: 'Figma → Settings → Security → Personal access tokens → Generate new token (lectura de archivos).',
    helpUrl: 'https://www.figma.com/developers/api#access-tokens',
    fields: [{ key: 'token', label: 'Personal access token', secret: true, placeholder: 'figd_…' }],
  },
  {
    id: 'firebase',
    name: 'Firebase',
    about: 'Proyectos, apps, despliegues (hosting, functions, reglas) y Firestore.',
    help: 'Instala la CLI y entra una vez en la terminal: npm i -g firebase-tools && firebase login',
    helpUrl: 'https://firebase.google.com/docs/cli',
    fields: [],
  },
  {
    id: 'eas',
    name: 'Expo EAS (Play y TestFlight)',
    about: 'Compila la app en la nube y la sube a Google Play o TestFlight.',
    help: 'En la terminal: npm i -g eas-cli && eas login. Para subir, configura eas.json (submit).',
    helpUrl: 'https://docs.expo.dev/submit/introduction/',
    fields: [],
  },
  {
    id: 'kubernetes',
    name: 'Kubernetes',
    about: 'Contextos, pods, logs, despliegues, aplicar manifiestos y escalar.',
    help: 'Usa kubectl y tu archivo ~/.kube/config (el contexto que ya tengas).',
    helpUrl: 'https://kubernetes.io/docs/tasks/tools/',
    fields: [],
  },
  {
    id: 'kicad',
    name: 'KiCad',
    about: 'Revisa esquemas y placas (ERC/DRC) y exporta Gerber, BOM, PDF, STEP e imágenes.',
    help: 'Instala KiCad 8 o 9; Zinarix usa su kicad-cli.',
    helpUrl: 'https://www.kicad.org/download/',
    fields: [],
  },
  {
    id: 'itch',
    name: 'itch.io',
    about: 'Publica tu juego exportado con butler.',
    help: 'Instala butler. Pon aquí tu API key (itch.io → Settings → API keys) o entra con: butler login',
    helpUrl: 'https://itch.io/user/settings/api-keys',
    fields: [
      {
        key: 'token',
        label: 'API key (opcional si usas butler login)',
        secret: true,
        optional: true,
      },
      { key: 'user', label: 'Usuario de itch.io', optional: true, placeholder: 'mi-usuario' },
    ],
  },
  {
    id: 'steam',
    name: 'Steam',
    about: 'Sube una compilación a Steam con steamcmd.',
    help: 'Instala steamcmd y entra una vez en la terminal (steamcmd +login tu_usuario) para que guarde la sesión y el código de Steam Guard.',
    helpUrl: 'https://partner.steamgames.com/doc/sdk/uploading',
    fields: [{ key: 'user', label: 'Usuario de Steam (cuenta de compilación)' }],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    about: 'Sube el video exportado a tu canal (privado, oculto o público).',
    help: 'Pulsa "Iniciar sesión con Google" en esta sección. Usa el mismo cliente de Google que Correo y Google Cloud.',
    fields: [],
  },
  {
    id: 'thingiverse',
    name: 'Thingiverse',
    about: 'Publica tus modelos 3D exportados.',
    help: 'Thingiverse → Apps → Create an App → copia el App Token.',
    helpUrl: 'https://www.thingiverse.com/apps/create',
    fields: [{ key: 'token', label: 'App token', secret: true }],
  },
  ...OPTIONAL_INTEGRATIONS,
];

export const INTEGRATION_IDS = INTEGRATIONS.map((i) => i.id);

export function integrationInfo(id: string): IntegrationInfo | undefined {
  return INTEGRATIONS.find((i) => i.id === id);
}

/** What Settings shows of one service (never a secret). */
export interface IntegrationStatus {
  id: IntegrationId;
  /** Has its required fields saved (key services) / its CLI was found (CLI services). */
  connected: boolean;
  /** Values of the non-secret fields, and "••••" for the saved secret ones. */
  values: Record<string, string>;
  /** CLI services: where the program was found, or why not. */
  detail?: string;
  /** The switch of Settings (optional services start off). */
  enabled?: boolean;
  /** The on / off options of the service (IntegrationInfo.options). */
  options?: Record<string, boolean>;
}

// ---------------------------------------------------------------------------------------
// Optional integrations: the switch and the agent's tools

/** Whether a service starts on (the first services) or off (the optional ones). */
export function enabledByDefault(info: IntegrationInfo): boolean {
  return info.enabledByDefault !== false;
}

/**
 * The services of each optional tool (aws_s3_list → aws), from the registry. A tool is
 * usually one service's; web_search belongs to every search service (Brave, Tavily…), and
 * it is offered while any of them is on.
 */
const TOOL_SERVICES = new Map<string, IntegrationId[]>();
const TOOL_WRITES = new Set<string>();
for (const i of INTEGRATIONS)
  for (const kind of ['read', 'write'] as const)
    for (const t of i.tools?.[kind] ?? []) {
      const list = TOOL_SERVICES.get(t) ?? [];
      TOOL_SERVICES.set(t, [...list, i.id]);
      if (kind === 'write') TOOL_WRITES.add(t);
    }
/** Tools that several services share (web_search): every other tool has one service. */
export const SHARED_OPTIONAL_TOOLS: readonly string[] = [...TOOL_SERVICES]
  .filter(([, s]) => s.length > 1)
  .map(([t]) => t);

/** Prefixes of the optional tools (aws_, neon_, notify_…): a future tool there asks too. */
export const OPTIONAL_TOOL_PREFIXES: readonly string[] = [
  ...new Set(
    [...TOOL_SERVICES.keys()]
      .filter((t) => !SHARED_OPTIONAL_TOOLS.includes(t))
      .map((t) => t.slice(0, t.indexOf('_') + 1)),
  ),
];

/** The (first) service of an optional tool, or undefined for the rest of the tools. */
export function optionalToolService(tool: string): IntegrationId | undefined {
  return TOOL_SERVICES.get(tool)?.[0];
}

/** Every service of an optional tool (several for web_search). */
export function optionalToolServices(tool: string): readonly IntegrationId[] {
  return TOOL_SERVICES.get(tool) ?? [];
}

/**
 * An optional integration tool that writes, publishes, deploys, sends, pays or moves a
 * machine: the user approves it every time. Unknown names with an optional prefix count as
 * writes (safe by default); reads (declared in `tools.read`) do not ask.
 */
export function optionalToolWrites(tool: string): boolean {
  if (TOOL_WRITES.has(tool)) return true;
  if (TOOL_SERVICES.has(tool)) return false;
  return OPTIONAL_TOOL_PREFIXES.some((p) => tool.startsWith(p));
}

/** Mercado Pago: only test credentials (TEST-…). Production ones (APP_USR-…) move money. */
export function mercadoPagoTestKey(key: string): boolean {
  return /^TEST-[\w-]{20,}$/.test(key.trim());
}

/** Stripe: only test keys (sk_test_ / rk_test_). Live keys could move real money. */
export function stripeTestKey(key: string): boolean {
  return /^(sk|rk)_test_[A-Za-z0-9]{10,}$/.test(key.trim());
}
