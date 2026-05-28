// Re-export DatadogClient as the provider for @hugr-datadog/core.
// Keeps @hugr-datadog/shared as the single source of the Datadog HTTP client.

export { DatadogClient, type DatadogClientConfig } from "@hugr-datadog/shared";
