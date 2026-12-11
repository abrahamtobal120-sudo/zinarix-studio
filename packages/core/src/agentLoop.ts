import type { ChatMessage, ToolCall, ToolDefinition } from '@omni/shared';
import type { OmniEvent, StreamRequest } from './omni.js';
import {
  ToolTagFilter,
  leakedToolCalls,
  parseToolCalls,
  protocolBlock,
  resultsMessage,
  toolsUnsupported,
  withProtocol,
} from './textTools.js';

/**
 * 0A.6 — the one agent loop of Varen: the desktop agent (apps/desktop main/agent.ts) and the
 * terminal agent (`omni agent`, runHeadlessAgent) both run it. The loop knows how to talk to a
 * model step by step; everything that depends on where it runs comes in from outside:
 *
 * - the tools on offer each step and how a call is executed (approvals, hooks, sandbox…);
 * - what to do when the model wants to finish (Stop hooks, "you showed code but saved nothing");
 * - how a notice is shown (the desktop says it in Spanish in the chat, the CLI on stderr).
 *
 * What the loop does by itself, the same everywhere:
 * - native function calling, with a switch to the text protocol (textTools.ts) when the
 *   provider refuses tools or the model writes its calls as JSON in the answer;
 * - CLI agents (Claude Code, Codex…) get the protocol in the user turn, with a preamble;
 * - an answer cut off by the output limit is continued (up to 3 times in a row);
 * - consecutive read-only calls run in parallel (when `parallel` says which ones are);
 * - the same call repeated in a row is warned about at the 3rd time and stops the run at the 6th;
 * - token and cost totals, per step and for the whole run (helpers add theirs with addCost).
 */

export type StreamFn = (req: StreamRequest, signal: AbortSignal) => AsyncIterable<OmniEvent>;

/** How the model gets its tools: native function calling, the text protocol, or a CLI agent. */
export type LoopToolMode = 'native' | 'text' | 'cli';

/** What a tool returns to the loop (the host may add fields, e.g. a screenshot). */
export interface LoopToolOut {
  ok: boolean;
  content: string;
}

export interface LoopTotals {
  usd: number | null;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

/**
 * Why the loop ended. done: the model answered without tools · max_steps: the step limit ·
 * aborted: the signal · stuck: the same call 6 times in a row · paused: `pause` said so.
 */
export type LoopStop = 'done' | 'max_steps' | 'aborted' | 'stuck' | 'paused';

/** Something the user should know; the host words it (and may act on it). */
export type LoopNotice =
  /** The provider refused native tools: they go as text from now on. */
  | { kind: 'tools_unsupported' }
  /** The model wrote its tool calls as text: they ran, and go as text from now on. */
  | { kind: 'tools_leaked' }
  /** The answer hit the output limit: the model is asked to go on. */
  | { kind: 'continue' }
  /** A notice of the provider layer (redaction, fallback, budget). */
  | { kind: 'provider'; providerKind: string; message: string };

export type LoopEvent =
  | { type: 'start'; provider: string; model: string; step: number }
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'notice'; notice: LoopNotice }
  | {
      type: 'step';
      step: number;
      usd: number | null;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    };

/** The tools of one step: those sent with the request and those the protocol lists. */
export interface LoopStepTools {
  /** Sent as native tools (not sent in text mode). */
  request: ToolDefinition[];
  /** Listed in the text protocol and recognized in leaked calls (default: request). */
  offered?: ToolDefinition[];
}

export interface ExecContext {
  mode: LoopToolMode;
  step: number;
  /** Adds a helper's (or a summary's) usage to this run's totals. */
  addCost: (c: LoopTotals) => void;
}

export interface AgentLoopOptions<R extends LoopToolOut = LoopToolOut> {
  stream: StreamFn;
  /** The transcript; read again every step (compact may replace `messages`). */
  conversation: { messages: ChatMessage[] };
  signal: AbortSignal;
  /** The mode the first step starts in. */
  mode: LoopToolMode;
  maxSteps: number;
  /** Fields every request carries (model, role, cwd, reasoning, readOnly…). */
  request?: Omit<StreamRequest, 'messages' | 'tools'>;
  /** Refresh the model at a step boundary, after the previous tools have finished. */
  prepareStep?: () => Promise<{
    settings: Pick<StreamRequest, 'model' | 'reasoning'>;
    mode?: LoopToolMode;
  }>;
  /** The tools on offer this step (they may change: tool groups load during the run). */
  tools: (mode: LoopToolMode, step: number) => LoopStepTools;
  /** Runs one tool call. Never throws for a tool error: returns ok false. */
  execute: (call: ToolCall, ctx: ExecContext) => Promise<R>;
  emit: (ev: LoopEvent) => void;
  /** For CLI agents, before the protocol (they never see the system prompt). */
  cliPreamble?: string;
  /** Calls that may run in parallel with their neighbours (read-only ones). */
  parallel?: (name: string) => boolean;
  /** Calls counted by the repeat guard (default: all; others reset it). */
  repeatCounts?: (name: string) => boolean;
  /** Before every step but the first: true pauses the run (cost or time limit). */
  pause?: (step: number, totals: LoopTotals) => boolean;
  /** Before every request: may summarize the old part of the conversation. */
  compact?: (
    conversation: { messages: ChatMessage[] },
    offered: ToolDefinition[],
    addCost: (c: LoopTotals) => void,
    mode: LoopToolMode,
  ) => Promise<void>;
  /**
   * The model answered without tools. A string sends it back to work with that message
   * (Stop hooks, a nudge); null lets the run end.
   */
  onEnd?: (info: { step: number; text: string }) => Promise<string | null>;
  /** The text of a tool result as it goes into the conversation (token saver). */
  resultContent?: (content: string, mode: LoopToolMode) => string;
  /**
   * After the step's calls ran, before their results enter the conversation: may change the
   * results and return what to do after they are in (e.g. add screenshots).
   */
  processResults?: (
    calls: ToolCall[],
    results: Map<string, R>,
    mode: LoopToolMode,
  ) => Promise<((messages: ChatMessage[]) => void) | void>;
  /** After the results are in the conversation (e.g. shorten old tool results). */
  afterResults?: (messages: ChatMessage[], mode: LoopToolMode) => void;
  /** Written (and emitted) between steps and before a Stop-hook round (default none). */
  separator?: string;
  /** Prefix of the ids given to calls written as text. */
  idPrefix?: string;
}

export interface AgentLoopResult {
  stop: LoopStop;
  /** Everything the model wrote (without tool calls), with the separators; not trimmed. */
  text: string;
  /** The last answer (an answer continued after a cut-off counts as one). */
  lastText: string;
  /** Model requests made. */
  steps: number;
  totals: LoopTotals;
  /** The mode the run ended in. */
  mode: LoopToolMode;
  /** stop "stuck": the tool that was called over and over. */
  stuckTool?: string;
  /** stop "stuck": how many times in a row. */
  repeats?: number;
}

/** Cut-off answers continued in a row before the run gives up continuing. */
export const MAX_CUT_ROUNDS = 3;
/** The 6th identical call in a row stops the run (the 3rd already warns). */
export const MAX_REPEATS = 5;

export const CUT_OFF_MESSAGE =
  'Your answer was cut off by the output limit. Continue exactly where you stopped, without repeating what you already wrote. If you were about to use a tool, call it now.';

const repeatWarning = (n: number) =>
  `\n\nYou have made this exact call ${n} times in a row and the result is the same. Repeating it will not help: do something different.`;

/** The arguments in one canonical form, so "{"a":1}" and "{ "a": 1 }" are the same call. */
function canonical(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw || '{}'));
  } catch {
    return raw;
  }
}

export async function runAgentLoop<R extends LoopToolOut>(
  o: AgentLoopOptions<R>,
): Promise<AgentLoopResult> {
  const conv = o.conversation;
  const totals: LoopTotals = { usd: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 };
  const addCost = (c: LoopTotals) => {
    totals.usd = totals.usd === null || c.usd === null ? null : totals.usd + c.usd;
    totals.inputTokens += c.inputTokens;
    totals.outputTokens += c.outputTokens;
    totals.latencyMs += c.latencyMs ?? 0;
  };
  const sep = o.separator ?? '';
  const prefix = o.idPrefix ?? 't';
  let mode = o.mode;
  let finalText = '';
  let lastText = '';
  /** The parts of a cut-off answer already received. */
  let carried = '';
  let cutRounds = 0;
  let lastCall = '';
  let repeats = 0;
  let steps = 0;
  const result = (stop: LoopStop, extra: Partial<AgentLoopResult> = {}): AgentLoopResult => ({
    stop,
    text: finalText,
    lastText,
    steps,
    totals,
    mode,
    ...extra,
  });
  const say = (text: string) => {
    if (!text) return;
    finalText += text;
    o.emit({ type: 'text', delta: text });
  };

  for (let step = 0; step < o.maxSteps; step++) {
    if (o.signal.aborted) return result('aborted');
    if (step > 0 && o.pause?.(step, totals)) return result('paused');
    const prepared = o.prepareStep ? await o.prepareStep() : undefined;
    if (o.signal.aborted) return result('aborted');
    if (prepared?.mode) {
      mode = prepared.mode;
      // Provider-specific reasoning and tool metadata belong to the previous model.
      conv.messages = conv.messages.map((message) => {
        if (message.role === 'tool' && mode !== 'native')
          return {
            role: 'user',
            content: resultsMessage(
              [
                {
                  name: message.name ?? message.toolCallId,
                  ok: !message.isError,
                  content: message.content,
                },
              ],
              [],
            ),
          };
        if (message.role !== 'assistant') return message;
        const { raw: _raw, toolCalls, ...assistant } = message;
        if (mode === 'native') return { ...assistant, toolCalls };
        return assistant;
      });
    }
    const set = o.tools(mode, step);
    const offered = set.offered ?? set.request;
    const offeredNames = new Set(offered.map((t) => t.name));
    if (o.compact) await o.compact(conv, offered, addCost, mode);
    const messages =
      mode === 'native'
        ? conv.messages
        : withProtocol(
            conv.messages,
            mode === 'cli'
              ? `${o.cliPreamble ? `${o.cliPreamble}\n\n` : ''}${protocolBlock(offered, true)}`
              : protocolBlock(offered, false),
            mode === 'cli' ? 'user' : 'system',
          );
    let text = '';
    let stop = '';
    let raw: { adapter: string; content: unknown } | undefined;
    const calls = new Map<string, ToolCall>();
    const filter = mode === 'native' ? null : new ToolTagFilter();
    const stepCost: LoopTotals = { usd: null, inputTokens: 0, outputTokens: 0, latencyMs: 0 };
    steps = step + 1;
    try {
      for await (const ev of o.stream(
        {
          ...o.request,
          ...(prepared && {
            model: prepared.settings.model,
            reasoning: prepared.settings.reasoning,
          }),
          messages,
          // Text-protocol API models get no native tools (the provider would refuse them);
          // CLI agents still get the list, which is what lets them edit the project.
          tools: mode === 'text' ? undefined : set.request,
        },
        o.signal,
      )) {
        switch (ev.type) {
          case 'start':
            o.emit({ type: 'start', provider: ev.provider, model: ev.model, step });
            break;
          case 'text': {
            text += ev.delta;
            const shown = filter ? filter.push(ev.delta) : ev.delta;
            if (shown) o.emit({ type: 'text', delta: shown });
            break;
          }
          case 'reasoning':
            o.emit({ type: 'reasoning', delta: ev.delta });
            break;
          case 'tool_call': {
            const c = calls.get(ev.id) ?? { id: ev.id, name: ev.name, arguments: '' };
            c.arguments += ev.argsDelta;
            if (ev.name) c.name = ev.name;
            calls.set(ev.id, c);
            break;
          }
          case 'raw':
            raw = { adapter: ev.adapter, content: ev.content };
            break;
          case 'notice':
            o.emit({
              type: 'notice',
              notice: { kind: 'provider', providerKind: ev.kind, message: ev.message },
            });
            break;
          case 'error':
            throw new Error(ev.message);
          case 'cost':
            Object.assign(stepCost, {
              usd: ev.usd,
              inputTokens: ev.inputTokens,
              outputTokens: ev.outputTokens,
              latencyMs: ev.latencyMs,
            });
            addCost(ev);
            break;
          case 'done':
            stop = ev.stopReason;
            break;
          default:
            break;
        }
      }
    } catch (e) {
      // The provider refused the tools (no function calling): this step again, with the
      // text protocol, which works with any model.
      if (mode === 'native' && !text && !calls.size && toolsUnsupported(e)) {
        mode = 'text';
        o.emit({ type: 'notice', notice: { kind: 'tools_unsupported' } });
        step--;
        continue;
      }
      throw e;
    }
    const rest = filter?.flush();
    if (rest) o.emit({ type: 'text', delta: rest });
    o.emit({ type: 'step', step: step + 1, ...stepCost });

    let toolCalls: ToolCall[];
    let badCalls: string[] = [];
    let visible: string;
    const ids = `${prefix}${step}c`;
    // Small local models often write the call as JSON in the answer instead of calling the
    // tool: the calls are run, and the model gets the text protocol from here on.
    const leaked =
      mode === 'native' && !calls.size ? leakedToolCalls(text, offeredNames, ids) : undefined;
    if (leaked?.calls.length || leaked?.errors.length) {
      mode = 'text';
      o.emit({ type: 'notice', notice: { kind: 'tools_leaked' } });
      visible = leaked.visible;
      toolCalls = leaked.calls;
      badCalls = leaked.errors;
      conv.messages.push({ role: 'assistant', content: leaked.kept });
    } else if (mode === 'native') {
      visible = text;
      toolCalls = [...calls.values()].map((c, i) => ({ ...c, id: c.id || `call_${step}_${i}` }));
      conv.messages.push({
        role: 'assistant',
        content: text,
        ...(toolCalls.length ? { toolCalls } : {}),
        ...(raw ? { raw } : {}),
      });
    } else {
      let parsed = parseToolCalls(text, ids);
      if (!parsed.calls.length && !parsed.errors.length)
        parsed = leakedToolCalls(text, offeredNames, ids);
      visible = parsed.calls.length || parsed.errors.length ? parsed.visible : text;
      toolCalls = parsed.calls;
      badCalls = parsed.errors;
      conv.messages.push({ role: 'assistant', content: parsed.kept || text });
    }
    finalText += visible;
    if (visible.trim()) lastText = (carried + visible).trim();

    if (!toolCalls.length && !badCalls.length) {
      // The answer hit the output limit: it is not finished, the model goes on from there.
      if (stop === 'max_tokens' && text.trim() && !o.signal.aborted && cutRounds < MAX_CUT_ROUNDS) {
        cutRounds++;
        carried += visible;
        o.emit({ type: 'notice', notice: { kind: 'continue' } });
        conv.messages.push({ role: 'user', content: CUT_OFF_MESSAGE });
        continue;
      }
      carried = '';
      const again =
        o.onEnd && !o.signal.aborted ? await o.onEnd({ step: step + 1, text: visible }) : null;
      if (again) {
        conv.messages.push({ role: 'user', content: again });
        say(sep);
        continue;
      }
      return result(o.signal.aborted ? 'aborted' : 'done');
    }

    // Consecutive parallel-safe calls run together; anything else runs in order (approvals).
    const results = new Map<string, R>();
    const ctx: ExecContext = { mode, step: step + 1, addCost };
    for (let i = 0; i < toolCalls.length && !o.signal.aborted;) {
      let j = i;
      while (j < toolCalls.length && o.parallel?.(toolCalls[j]!.name)) j++;
      if (j > i) {
        const batch = toolCalls.slice(i, j);
        const out = await Promise.all(batch.map((c) => o.execute(c, ctx)));
        batch.forEach((c, k) => results.set(c.id, out[k]!));
        i = j;
      } else {
        results.set(toolCalls[i]!.id, await o.execute(toolCalls[i]!, ctx));
        i++;
      }
    }
    const resultOf = (call: ToolCall): LoopToolOut =>
      results.get(call.id) ?? { ok: false, content: 'Cancelled by the user.' };
    // A model that repeats one identical call is stuck: it is told once it is the third
    // time, and at the sixth the run stops instead of spending steps up to the limit.
    let stuck: string | undefined;
    for (const call of toolCalls) {
      if (o.repeatCounts && !o.repeatCounts(call.name)) {
        lastCall = '';
        repeats = 0;
        continue;
      }
      const signature = `${call.name} ${canonical(call.arguments)}`;
      repeats = signature === lastCall ? repeats + 1 : 0;
      lastCall = signature;
      const r = results.get(call.id);
      if (repeats >= MAX_REPEATS) stuck = call.name;
      else if (repeats >= 2 && r) r.content += repeatWarning(repeats + 1);
    }
    const after = await o.processResults?.(toolCalls, results, mode);
    const content = (c: string) => (o.resultContent ? o.resultContent(c, mode) : c);
    if (mode === 'native') {
      for (const call of toolCalls) {
        const r = resultOf(call);
        conv.messages.push({
          role: 'tool',
          toolCallId: call.id,
          name: call.name,
          content: content(r.content),
          isError: !r.ok,
        });
      }
    } else {
      // Text protocol: every result of the step goes back in one user message.
      conv.messages.push({
        role: 'user',
        content: resultsMessage(
          toolCalls.map((c) => {
            const r = resultOf(c);
            return { name: c.name, ok: r.ok, content: content(r.content) };
          }),
          badCalls,
        ),
      });
    }
    o.afterResults?.(conv.messages, mode);
    if (after) after(conv.messages);
    if (o.signal.aborted) return result('aborted');
    if (stuck) return result('stuck', { stuckTool: stuck, repeats: MAX_REPEATS + 1 });
    say(sep);
  }
  return result('max_steps');
}
