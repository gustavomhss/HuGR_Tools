// HuGR Tool Protocol v1 — shared library for composite tools.
export type * from "./types.js";
export { DegradedTracker, classifyError, redact, type AttemptOptions } from "./degraded.js";
export {
  InMemoryMemoryStore,
  KvMemoryStore,
  FileMemoryStore,
  processMemoryStore,
  resolveMemoryStore,
  memoryKey,
  recallAndPersist,
  loadPrevious,
  type MemoryStore,
  type MemoryRecord,
  type KvLike,
  type FsLike,
  type RecallInput,
  type RecallResult,
} from "./memory.js";
export { detectOnset, pointOnset, summarizeOnset, mean, max, min, type Point, type SignalOnset } from "./onset.js";
export { withAwsRetry, resolveRetryPolicy, isRetryableAwsError, paginate, mapLimit, accountFromArn, type RetryPolicy, type PageResult } from "./aws.js";
export { injectSkill, allSkillRules, type SkillSpec } from "./skill.js";
export { buildEnvelope, renderEnvelope, clamp, round2, DEFAULT_MAX_CHARS, type EnvelopeParts } from "./envelope.js";
export { hugrEnvelopeSchema, extractEnvelope } from "./schema.js";
