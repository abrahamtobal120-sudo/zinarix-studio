import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { exitCodeFor, isOmniError } from '@omni/shared';
import type { ChatMessage, ToolCall } from '@omni/shared';
import type { ApproveLevel } from './agentPolicy.js';
import { decide, toolsFor } from './agentPolicy.js';
import type { HookEvent, ProjectContext, ProjectHook } from './agentProject.js';
import { hookMatches, loadProject, projectPrompt, runHook } from './agentProject.js';
import { TOOL_DEFS, cleanEnv, projectCommands, projectTree, runTool } from './agentTools.js';
import type { LoopNotice, LoopToolOut, StreamFn } from './agentLoop.js';
import { runAgentLoop } from './agentLoop.js';

/**
 * Fase 15 — the agent without a UI: `omni agent -p "…" --approve=read-only --json`, for CI
 * and scripts, and the entry point of the SDK (`runHeadlessAgent` from @omni/core).
 *
 * It follows the project's rules, lists its skills and runs its hooks (Fases 1 and 4), works
 * only inside one folder, and decides every action with the approval level given up front.
 */

export type AgentStop = 'done' | 'max_steps' | 'aborted' | 'error' | 'blocked';

export interface AgentToolRecord {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** Refused by the approval level or a hook (never run). */
  denied?: string;
}

export type HeadlessEvent =
  | { type: 'start'; model: string; cwd: string; approve: ApproveLevel; rules: string[] }
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; content: string; denied?: string }
  | { type: 'file_changed'; path: string }
  | { type: 'notice'; message: string }
  | { type: 'step'; step: number; usd: number | null; inputTokens: number; outputTokens: number };

export interface HeadlessOptions {
  prompt: string;
  /** Folder the agent works in (default process.cwd()). */
  cwd?: string;
  approve: ApproveLevel;
  /** "provider/model"; default the configured agent/chat model. */
  model?: string;
  /** Model turns before stopping (default 40). */
  maxSteps?: number;
  /** Run the project's hooks (default: yes, except at read-only). */
  hooks?: boolean;
  /** Extra system instruction. */
  system?: string;
  signal?: AbortSignal;
  onEvent?: (ev: HeadlessEvent) => void;
  env?: NodeJS.ProcessEnv;
  /** Pre-loaded project context (tests). */
  project?: ProjectContext;
}

export interface HeadlessResult {
  ok: boolean;
  stop: AgentStop;
  /** The agent's final answer (its last text). */
  text: string;
  model: string;
  cwd: string;
  approve: ApproveLevel;
  steps: number;
  tools: AgentToolRecord[];
  filesChanged: string[];
  rules: string[];
  usage: { inputTokens: number; outputTokens: number; usd: number | null };
  durationMs: number;
  error?: string;
  /** Exit code a CLI should use for this error (auth 3, rate limit 4, budget 5…). */
  errorExit?: number;
}

export const DEFAULT_MAX_STEPS = 40;

const BASE_PROMPT = `You are Zinarix, a coding agent running without a user interface (for example in CI).
Nobody can answer questions during this run: decide on your own, do the task completely, and end with a short summary of what you did and what is left.
Work only inside the project folder. Read before you edit, keep changes small and in the style of the code, and when you can run commands, run the tests that cover your change.
Never try to publish (git push, opening pull requests, deploying): the job that started you does that.`;

function levelPrompt(level: ApproveLevel): string {
  if (level === 'read-only')
    return 'This run is read-only: you can list, read and search files, but not change anything or run commands. Answer from what you read.';
  if (level === 'auto-edit') return 'You can read and edit files, but you cannot run commands.';
  return 'You can read and edit files and run commands (tests, builds, linters).';
}

function parseArgs(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function runHeadlessAgent(
  stream: StreamFn,
  opts: HeadlessOptions,
): Promise<HeadlessResult> {
  const started = Date.now();
  const cwd = realpathSync(opts.cwd ?? process.cwd());
  const env = opts.env ?? process.env;
  const signal = opts.signal ?? new AbortController().signal;
  const emit = opts.onEvent ?? (() => {});
  const maxSteps = Math.max(1, opts.maxSteps ?? DEFAULT_MAX_STEPS);
  const project = opts.project ?? loadProject(cwd);
  const useHooks = opts.hooks ?? opts.approve !== 'read-only';
  const hooks: ProjectHook[] = useHooks ? project.hooks : [];
  const sessionId = randomUUID();
  const hookEnv = cleanEnv(env);

  const { text: projectText, used: rules } = projectPrompt(project);
  const system = [BASE_PROMPT, levelPrompt(opts.approve), opts.system ?? '', projectText]
    .filter(Boolean)
    .join('\n\n');
  const toolDefs = toolsFor(opts.approve).map((n) => TOOL_DEFS[n]);

  const result: HeadlessResult = {
    ok: false,
    stop: 'done',
    text: '',
    model: opts.model ?? '',
    cwd,
    approve: opts.approve,
    steps: 0,
    tools: [],
    filesChanged: [],
    rules,
    usage: { inputTokens: 0, outputTokens: 0, usd: 0 },
    durationMs: 0,
  };
  const finish = (stop: AgentStop, error?: string): HeadlessResult => {
    result.stop = stop;
    result.ok = stop === 'done';
    if (error) result.error = error;
    result.durationMs = Date.now() - started;
    return result;
  };

  /** Runs the hooks of an event; returns the block reason, or the extra context. */
  const fire = async (
    event: HookEvent,
    fields: Record<string, unknown>,
    tool?: string,
  ): Promise<{ block: string | null; context: string[] }> => {
    const context: string[] = [];
    for (const h of hooks.filter((x) => x.event === event && hookMatches(x.matcher, tool))) {
      const v = await runHook(
        h,
        { hook_event_name: event, session_id: sessionId, cwd, ...fields },
        cwd,
        hookEnv,
      );
      if (v.warning) emit({ type: 'notice', message: `hook ${h.source}: ${v.warning}` });
      if (v.block) return { block: v.message, context };
      if (v.message) context.push(v.message);
    }
    return { block: null, context };
  };

  emit({ type: 'start', model: result.model, cwd, approve: opts.approve, rules });

  const prompt = await fire('UserPromptSubmit', { prompt: opts.prompt });
  if (prompt.block) return finish('blocked', `UserPromptSubmit hook: ${prompt.block}`);
  // The file map goes with the task, not in the system prompt: that one stays identical
  // between runs, so providers can cache it.
  const tree = projectTree(cwd);
  const commands = opts.approve === 'full' ? projectCommands(cwd) : '';
  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    {
      role: 'user',
      content: [
        opts.prompt,
        prompt.context.length
          ? `<hook-context>\n${prompt.context.join('\n')}\n</hook-context>`
          : '',
        tree ? `<project-files>\n${tree}\n</project-files>` : '',
        commands ? `<project-commands>\n${commands}\n</project-commands>` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
  const changed = new Set<string>();
  const seen = new Set<string>();
  const conversation = { messages };
  let stopHookRan = false;
  let nudged = false;

  /** One tool call: the approval level and the hooks decide, then agentTools runs it. */
  const execute = async (call: ToolCall): Promise<LoopToolOut> => {
    const args = parseArgs(call.arguments);
    if (!args) {
      result.tools.push({ name: call.name, args: {}, ok: false });
      return {
        ok: false,
        content: 'The arguments were not valid JSON. Call the tool again with a JSON object.',
      };
    }
    emit({ type: 'tool_call', id: call.id, name: call.name, args });
    let denied: string | undefined;
    const d = decide(opts.approve, call.name, args);
    if (!d.allow) denied = d.reason;
    if (!denied) {
      const pre = await fire('PreToolUse', { tool_name: call.name, tool_input: args }, call.name);
      if (pre.block) denied = `Blocked by a PreToolUse hook: ${pre.block}`;
    }
    if (denied) {
      result.tools.push({ name: call.name, args, ok: false, denied });
      emit({
        type: 'tool_result',
        id: call.id,
        name: call.name,
        ok: false,
        content: denied,
        denied,
      });
      return { ok: false, content: denied };
    }
    const out = await runTool(call.name, args, { root: cwd, signal, env, seen });
    let content = out.content;
    if (out.changed) {
      changed.add(out.changed);
      emit({ type: 'file_changed', path: out.changed });
    }
    const post = await fire(
      'PostToolUse',
      {
        tool_name: call.name,
        tool_input: args,
        tool_response: { success: out.ok, output: out.content.slice(0, 20_000) },
      },
      call.name,
    );
    if (post.block) content += `\n\nA PostToolUse hook reported a problem:\n${post.block}`;
    else if (post.context.length) content += `\n\n${post.context.join('\n')}`;
    result.tools.push({ name: call.name, args, ok: out.ok });
    emit({ type: 'tool_result', id: call.id, name: call.name, ok: out.ok, content });
    return { ok: out.ok, content };
  };

  try {
    // The same loop as the desktop agent (agentLoop.ts); only the tools and the words differ.
    const r = await runAgentLoop({
      stream,
      conversation,
      signal,
      mode: 'native',
      maxSteps,
      request: { model: opts.model, role: 'agent', cwd },
      tools: () => ({ request: toolDefs }),
      execute,
      idPrefix: 't',
      emit: (ev) => {
        switch (ev.type) {
          case 'start':
            result.model = `${ev.provider}/${ev.model}`;
            break;
          case 'text':
            emit({ type: 'text', delta: ev.delta });
            break;
          case 'step':
            emit({
              type: 'step',
              step: ev.step,
              usd: ev.usd,
              inputTokens: ev.inputTokens,
              outputTokens: ev.outputTokens,
            });
            break;
          case 'notice':
            emit({ type: 'notice', message: noticeText(ev.notice) });
            break;
          default:
            break;
        }
      },
      onEnd: async ({ text }) => {
        // Small models often show the new code in the answer and stop, without saving it.
        if (!nudged && opts.approve !== 'read-only' && !changed.size && text.includes('```')) {
          nudged = true;
          emit({ type: 'notice', message: 'the answer shows code but no file changed: asking' });
          return 'You wrote code in your answer but did not change any file: nothing was saved. If the task needs a change, make it now with edit_file or write_file. If no change is needed, say so in one line.';
        }
        // Stop hooks may send the agent back to work once (exit 2 = "not done yet").
        if (!stopHookRan) {
          stopHookRan = true;
          const stop = await fire('Stop', { stop_hook_active: false });
          if (stop.block) return `A Stop hook says the task is not finished:\n${stop.block}`;
        }
        return null;
      },
    });
    result.steps = r.steps;
    result.text = r.lastText;
    result.usage = {
      inputTokens: r.totals.inputTokens,
      outputTokens: r.totals.outputTokens,
      usd: r.totals.usd,
    };
    result.filesChanged = [...changed];
    switch (r.stop) {
      case 'done':
        return finish('done');
      case 'aborted':
        return finish('aborted');
      case 'max_steps':
        return finish('max_steps', `stopped after ${maxSteps} steps`);
      case 'stuck':
        return finish(
          'error',
          `stuck: the model made the same ${r.stuckTool} call ${r.repeats} times in a row`,
        );
      default:
        return finish('error', `stopped: ${r.stop}`);
    }
  } catch (e) {
    result.filesChanged = [...changed];
    if (signal.aborted) return finish('aborted');
    if (isOmniError(e)) result.errorExit = exitCodeFor(e);
    return finish('error', e instanceof Error ? e.message : String(e));
  }
}

function noticeText(n: LoopNotice): string {
  switch (n.kind) {
    case 'tools_unsupported':
      return 'the model has no function calling: tools go as text from now on';
    case 'tools_leaked':
      return 'the model wrote its tool calls as text: tools go as text from now on';
    case 'continue':
      return 'the answer hit the output limit: continuing';
    case 'provider':
      return n.message;
  }
}
