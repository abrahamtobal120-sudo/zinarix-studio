// The text protocol for tools lives in @omni/core, shared with the terminal agent.
export {
  ToolTagFilter,
  applyHunks,
  parsePatch,
  patchPaths,
  planPatch,
  leakedToolCalls,
  parseToolCalls,
  protocolBlock,
  resultsMessage,
  toolsUnsupported,
  withProtocol,
} from '@omni/core';
export type { ParsedCalls, PatchFileChange, PatchPlan } from '@omni/core';
