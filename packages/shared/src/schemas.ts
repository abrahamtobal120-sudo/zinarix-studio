import { z } from 'zod';

/**
 * Coding-agent CLIs Varen can drive (they run with the user's own login/subscription).
 * Each profile knows the CLI's flags and its streaming output format.
 */
export const CliProfile = z.enum([
  'claude',
  'codex',
  'gemini',
  'qwen',
  'cursor',
  'copilot',
  'opencode',
  'amp',
  'droid',
  'kiro',
  'goose',
  'cline',
  /** Any other CLI added by the user: prompt on stdin, plain-text answer, fixed extra args. */
  'generic',
]);
export type CliProfile = z.infer<typeof CliProfile>;

/** Families of provider APIs. Most providers are configured purely by catalog on top of these. */
export const AdapterId = z.enum([
  'openai-compatible',
  'openai-responses',
  'anthropic',
  'google-gemini',
  'google-vertex',
  'aws-bedrock',
  'azure-openai',
  'cohere',
  'huggingface',
  'cli-agent',
  'ibm-watsonx',
  'writer',
  'replicate',
]);
export type AdapterId = z.infer<typeof AdapterId>;

export const AuthSpec = z.object({
  type: z.enum(['bearer', 'header', 'query', 'none', 'aws-sigv4']),
  header: z.string().optional(),
  queryParam: z.string().optional(),
  /** "none" providers that still accept an optional bearer key (vLLM --api-key, etc). */
  optional: z.boolean().optional(),
});
export type AuthSpec = z.infer<typeof AuthSpec>;

export const CatalogModel = z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  context: z.number().int().positive().nullable().optional(),
  /** USD per 1M input tokens. */
  inputPrice: z.number().nonnegative().nullable().optional(),
  /** USD per 1M output tokens. */
  outputPrice: z.number().nonnegative().nullable().optional(),
  /** USD per 1M cache-read input tokens (when the provider publishes it). */
  cachedInputPrice: z.number().nonnegative().nullable().optional(),
  /** USD per 1M cache-write input tokens (Anthropic cache_creation). */
  cacheWritePrice: z.number().nonnegative().nullable().optional(),
  tools: z.boolean().nullable().optional(),
  vision: z.boolean().nullable().optional(),
  reasoning: z.boolean().nullable().optional(),
});
export type CatalogModel = z.infer<typeof CatalogModel>;

export const Supports = z.object({
  listModels: z.boolean(),
  streaming: z.boolean(),
  tools: z.boolean(),
  vision: z.boolean(),
  jsonMode: z.boolean(),
  embeddings: z.boolean(),
  fim: z.boolean(),
});
export type Supports = z.infer<typeof Supports>;

export const CatalogEntry = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'id must be kebab-case'),
  name: z.string().min(1),
  adapter: AdapterId,
  baseUrl: z
    .string()
    .url()
    .or(z.string().regex(/^https?:\/\/.*\{[a-z_]+\}/)),
  baseUrlParams: z
    .array(
      z.object({
        name: z.string(),
        label: z.string(),
        default: z.string().optional(),
        /** May be left empty (a `{placeholder}` for it then resolves to ""). */
        optional: z.boolean().optional(),
      }),
    )
    .default([]),
  auth: AuthSpec,
  /** Environment variables that hold the credential (API key / token), in lookup order. */
  envVars: z.array(z.string()).default([]),
  /**
   * Non-secret environment variables the provider also uses (endpoint, account or project
   * id, region). Documentation only: they are never read as a key.
   */
  envParams: z.array(z.string()).optional(),
  extraHeaders: z.record(z.string(), z.string()).optional(),
  docsUrl: z.string().url().nullable().optional(),
  keyUrl: z.string().url().nullable().optional(),
  region: z.enum(['us', 'eu', 'cn', 'global', 'local']),
  category: z.enum(['lab', 'aggregator', 'enterprise', 'asia', 'local', 'custom', 'cli']),
  modelsEndpoint: z.string().nullable(),
  supports: Supports,
  fallbackModels: z.array(CatalogModel).default([]),
  /**
   * For the "cli-agent" adapter: which CLI to run. The executable comes from the signed
   * catalog; the user may only point it at another path through the `command` param.
   */
  cli: z
    .object({
      profile: CliProfile,
      command: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
      /** Extra arguments, only for the "generic" profile (user-added CLIs). */
      args: z
        .array(z.string().regex(/^[A-Za-z0-9._:/@=+,-]+$/))
        .max(20)
        .optional(),
    })
    .optional(),
  status: z.enum(['active', 'deprecated', 'unverified']),
  verifiedAt: z.string().nullable(),
  notes: z.string().optional(),
});
export type CatalogEntry = z.infer<typeof CatalogEntry>;

export const Catalog = z
  .object({
    schemaVersion: z.literal(1),
    generatedAt: z.string(),
    providers: z.array(CatalogEntry).min(1),
  })
  .superRefine((cat, ctx) => {
    const seen = new Set<string>();
    for (const p of cat.providers) {
      if (seen.has(p.id))
        ctx.addIssue({ code: 'custom', message: `duplicate provider id ${p.id}` });
      seen.add(p.id);
    }
  });
export type Catalog = z.infer<typeof Catalog>;

export const ModelKind = z.enum([
  'chat',
  'embedding',
  'image',
  'audio',
  'moderation',
  'rerank',
  'other',
]);
export type ModelKind = z.infer<typeof ModelKind>;

export const ModelInfo = z.object({
  provider: z.string(),
  id: z.string(),
  label: z.string().optional(),
  kind: ModelKind,
  context: z.number().int().positive().nullable(),
  maxOutput: z.number().int().positive().nullable().optional(),
  inputPrice: z.number().nonnegative().nullable(),
  outputPrice: z.number().nonnegative().nullable(),
  capabilities: z.object({
    tools: z.boolean().nullable(),
    vision: z.boolean().nullable(),
    reasoning: z.boolean().nullable(),
    fim: z.boolean().nullable(),
  }),
  source: z.enum(['live', 'catalog', 'user']),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

// ---------- Chat ----------

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: string; data: string /* base64 */ }
  /**
   * A non-image attachment (PDF, audio, video, plain text) as base64. Each adapter sends the
   * kinds its provider accepts natively and replaces the rest with a short text note.
   */
  | { type: 'file'; mediaType: string; data: string /* base64 */; name?: string };

/** JSON Schema the response must follow (structured output). */
export interface ResponseSchema {
  /** Identifier some providers require (letters, digits, _ and -). */
  name: string;
  schema: Record<string, unknown>;
  /**
   * Ask for exact enforcement where the provider has it (OpenAI `strict`). Only valid when
   * every object sets additionalProperties:false and lists all its properties as required.
   */
  strict?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  /** JSON-encoded arguments. */
  arguments: string;
}

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentPart[] }
  | {
      role: 'assistant';
      content: string;
      toolCalls?: ToolCall[];
      /**
       * Provider-native content of this turn (e.g. Anthropic thinking blocks with signatures,
       * Gemini parts with thought signatures). Replayed verbatim by the adapter that produced
       * it so multi-step tool use keeps its reasoning; ignored by every other adapter.
       */
      raw?: { adapter: string; content: unknown };
    }
  | { role: 'tool'; toolCallId: string; name?: string; content: string; isError?: boolean };

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema of the arguments object. */
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  /** Nucleus sampling (0–1). Sent only when set. */
  topP?: number;
  /** Ask the model to reason more (maps to effort / reasoning params where supported). */
  reasoning?: 'low' | 'medium' | 'high';
  jsonMode?: boolean;
  /** Structured output: the reply must be JSON following this schema (implies jsonMode). */
  jsonSchema?: ResponseSchema;
  /** Project folder the request is about. Only CLI agents use it (as their working directory). */
  cwd?: string;
  /** Plan mode: CLI agents run read-only whatever their provider mode says. */
  readOnly?: boolean;
  /**
   * The chat's approval mode for CLI agents: "edit" (auto-approve) lets them edit files
   * without asking, "full" (full access) lets them do anything, also with no folder open
   * (they then work from the home folder). Raises the provider mode, never lowers it.
   */
  access?: 'edit' | 'full';
  /**
   * Answer only, for callers outside Varen (the Blender bridge): CLI agents run in a new
   * empty folder (not the project, not the home folder), with their tools switched off
   * where the CLI allows it. `cwd` is ignored.
   */
  noTools?: boolean;
}

export interface FimRequest {
  model: string;
  prefix: string;
  suffix: string;
  maxTokens?: number;
}

export interface EmbedRequest {
  model: string;
  input: string[];
}

export type ChatChunk =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool_call'; id: string; name: string; argsDelta: string }
  | {
      type: 'usage';
      /** All input tokens, including cache reads and cache writes. */
      inputTokens: number;
      outputTokens: number;
      cachedTokens?: number;
      /** Input tokens written to the prompt cache (billed above the base price by Anthropic). */
      cacheWriteTokens?: number;
      /**
       * The response was cut (cancelled or failed): counts are what was seen so far and
       * output may be estimated from the streamed text.
       */
      partial?: boolean;
    }
  | { type: 'error'; code: string; message: string; retryable: boolean }
  | { type: 'raw'; adapter: string; content: unknown }
  | { type: 'done'; stopReason: string };
