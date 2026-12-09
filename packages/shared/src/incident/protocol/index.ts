// @hugr-datadog/shared/incident/protocol — the incident protocol toolkit:
// onset, cross-system join, memory fingerprint, impact, degraded paths, skill injection.

export { detectOnset, earliestOnset, emptyOnset, meanStd, minutesBetween } from "./onset.js";
export type { Point, OnsetOptions, OnsetResult } from "./onset.js";
export { bucketOf, bucketize, densify, pearson, bestLag, topCounts, sumSeries } from "./join.js";
export { estimateImpact, formatUsd, formatCount, DEFAULT_IMPACT_RATES, IMPACT_ENV_KEYS } from "./impact.js";
export type { ImpactInput, ImpactEstimate, ImpactRates, Severity } from "./impact.js";
export { runSignals, applyPenalty, describeFailure } from "./degraded.js";
export type { SignalSpec, SignalSpecs, SignalOutcome, SignalStatus, DegradedRun } from "./degraded.js";
export {
  rememberAndMatch, resolveFingerprintStore, normalizeSignals, fingerprintHash, similarity,
  normalizeRoute, normalizeErrorClass, statusMixFromCounts, InMemoryFingerprintStore, KvFingerprintStore,
} from "./fingerprint.js";
export type { FingerprintSignals, FingerprintStore, FingerprintRecord, FingerprintMatch, MemoryResult, KvLike } from "./fingerprint.js";
export { renderSkill, withSkill, shq } from "./skill.js";
export type { Skill, NextAction } from "./skill.js";
export {
  CROSS_SYSTEM_HEADERS, CloudflareEdgeSource, DatadogApmSource, resolveIncidentSources, aggregateEdge, metricTag,
} from "./sources.js";
export type { EdgeSeries, EdgeSignalSource, ApmSeries, ApmSignalSource, TraceHit, RayHit, IncidentSources } from "./sources.js";
export { CorrelateInput, crossSystemJoin, classifyLocus, detectionLagMinutes } from "./correlate.js";
export type { CorrelateConfig, JoinRequest, JoinReport, Locus, EdgeStats, ApmStats, PrimarySignal } from "./correlate.js";
export { renderVerdict, joinPhrase, injectVerdict, shortIso } from "./render.js";
export type { IncidentVerdict } from "./render.js";
export { crossSystemActions } from "./actions.js";
