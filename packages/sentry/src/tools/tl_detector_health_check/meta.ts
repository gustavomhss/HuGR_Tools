// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_detector_health_check" as const,
  description: `Reports how many detectors are enabled across the org's projects and whether this detector's project is an outlier by that count. Does not evaluate this detector's firing history, event volume, or thresholds, so it cannot distinguish a false positive from a real regression.`,
};
