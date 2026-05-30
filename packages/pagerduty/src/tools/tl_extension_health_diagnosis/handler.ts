import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { ExtensionHealthDiagnosisInput } from "./schema.js";
import type {
  ExtensionHealthDiagnosisParams,
  ExtensionItem,
  ExtensionDetail,
  VendorDetail,
  EnrichedExtension,
  Diagnosis,
} from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchExtensions(
  ctx: ToolContext<PagerDutyClient>,
): Promise<{ extensions: ExtensionItem[] }> {
  return ctx.provider.get<{ extensions: ExtensionItem[] }>("/extensions", {
    "include[]": "services",
  });
}

async function fetchExtensionDetail(
  ctx: ToolContext<PagerDutyClient>,
  extensionId: string,
): Promise<{ extension: ExtensionDetail }> {
  return ctx.provider.get<{ extension: ExtensionDetail }>(
    `/extensions/${extensionId}`,
    {},
  );
}

async function fetchVendor(
  ctx: ToolContext<PagerDutyClient>,
  vendorId: string,
): Promise<{ vendor: VendorDetail }> {
  return ctx.provider.get<{ vendor: VendorDetail }>(`/vendors/${vendorId}`, {});
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeDiagnosis(ext: EnrichedExtension): Diagnosis {
  const base = { extension_id: ext.id, extension_name: ext.name };
  if (!ext.enabled) {
    return {
      ...base,
      root_cause: "AUTO_DISABLED",
      severity: "CRITICAL",
      remediation: `Investigate endpoint_url reachability and authentication, then re-enable via POST /extensions/${ext.id}/enable after resolving the root cause`,
    };
  }
  if (!ext.vendor_available) {
    return {
      ...base,
      root_cause: "SCHEMA_DEPRECATED",
      severity: "HIGH",
      remediation:
        "Extension schema no longer resolvable via vendor lookup. Contact PagerDuty support or recreate the extension using a currently supported extension schema",
    };
  }
  if (!ext.endpoint_url || ext.endpoint_url === "") {
    return {
      ...base,
      root_cause: "MISCONFIGURED_ENDPOINT",
      severity: "HIGH",
      remediation: `Set a valid endpoint_url for the extension via PUT /extensions/${ext.id}`,
    };
  }
  if (Object.keys(ext.config).length === 0) {
    return {
      ...base,
      root_cause: "MISCONFIGURED_CONFIG",
      severity: "MEDIUM",
      remediation: `Extension config object is empty. Populate required configuration fields via PUT /extensions/${ext.id}`,
    };
  }
  return { ...base, root_cause: "HEALTHY", severity: "NONE", remediation: null };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatExtensionSummary(ext: EnrichedExtension): string {
  const servicesList =
    ext.services.map((s) => `${s.name} (${s.id})`).join(", ") || "none";
  return [
    "## Extension Health Summary",
    `Extension ID: ${ext.id}`,
    `Name: ${ext.name}`,
    `Status: ${ext.enabled ? "enabled" : "disabled"}`,
    `Endpoint URL: ${ext.endpoint_url ?? "none"}`,
    `Schema ID: ${ext.extension_schema_id}`,
    `Services: ${servicesList}`,
    `Created: ${ext.created_at}`,
    `Updated: ${ext.updated_at}`,
  ].join("\n");
}

function formatRootCause(diag: Diagnosis): string {
  const remedLine = diag.remediation
    ? `- Remediation: ${diag.remediation}`
    : "- Remediation: None required";
  return [
    "## Root Cause Classification",
    `- Root Cause: ${diag.root_cause}`,
    `- Severity: ${diag.severity}`,
    remedLine,
  ].join("\n");
}

function formatVendorDetails(ext: EnrichedExtension): string {
  return [
    "## Vendor & Schema Details",
    `Vendor Name: ${ext.vendor_name}`,
    `Vendor Website: ${ext.vendor_website ?? "unavailable"}`,
    `Vendor Available: ${ext.vendor_available ? "true" : "false"}`,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const extensionHealthDiagnosisHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ExtensionHealthDiagnosisParams;
  validateRequiredString(params.service_id, "service_id");

  // Step 1: Fetch c1 — list all extensions
  const extListResp = await fetchExtensions(ctx);
  let filtered = extListResp.extensions.filter((ext) =>
    ext.extension_objects.some((obj) => obj.id === params.service_id),
  );
  if (params.extension_name) {
    const nameFilter = params.extension_name.toLowerCase();
    filtered = filtered.filter((ext) => ext.name.toLowerCase().includes(nameFilter));
  }
  if (filtered.length === 0) {
    throw noDataError("Extension", `service ${params.service_id}`);
  }
  const targetExtension = filtered[0]!;

  // Step 2: Fetch c2 — get extension detail (CRITICAL)
  const extDetailResp = await fetchExtensionDetail(ctx, targetExtension.id);
  const extDetail = extDetailResp.extension;

  // Step 3: Fetch c3 — get vendor (ENRICHMENT, degrade gracefully)
  let vendor: VendorDetail | null = null;
  try {
    const vendorResp = await fetchVendor(ctx, extDetail.extension_schema.id);
    vendor = vendorResp.vendor ?? null;
  } catch {
    // Degrade gracefully — vendor lookup is ENRICHMENT only
  }

  // Steps t2 + t3: Extract and Enrich
  const enrichedExtension: EnrichedExtension = {
    id: extDetail.id,
    name: extDetail.name,
    enabled: extDetail.enabled,
    endpoint_url: extDetail.endpoint_url ?? null,
    config: extDetail.config ?? {},
    extension_schema_id: extDetail.extension_schema.id,
    services: extDetail.extension_objects.map((o) => ({ id: o.id, name: o.name })),
    created_at: extDetail.created_at,
    updated_at: extDetail.updated_at,
    vendor_name: vendor?.name ?? "Unknown",
    vendor_website: vendor?.website ?? null,
    vendor_available: vendor !== null,
  };

  // Step t4: Compute diagnosis
  const diagnosis = computeDiagnosis(enrichedExtension);

  // Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const contextLine = `Diagnosing extension '${enrichedExtension.name}' (ID: ${enrichedExtension.id}) attached to service ${params.service_id}`;
  const body = [
    formatExtensionSummary(enrichedExtension),
    formatRootCause(diagnosis),
    formatVendorDetails(enrichedExtension),
  ].join("\n\n");
  const content = `${contextLine}\n\n${body}`;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // Hints
  const hints: string[] = [
    "Extension enabled=false means PagerDuty auto-disabled the integration due to repeated endpoint delivery failures or authentication errors.",
    "Extension schema ID links the extension to a vendor definition. If the vendor cannot be resolved, the extension schema may be deprecated.",
    "Re-enable a disabled extension via POST /extensions/{id}/enable only after resolving the root cause to prevent immediate re-disabling.",
  ];
  if (!enrichedExtension.enabled) {
    hints.push(
      `Extension '${enrichedExtension.name}' is auto-disabled. Resolve endpoint or authentication issues before attempting re-enable via POST /extensions/${enrichedExtension.id}/enable.`,
    );
  }
  if (!enrichedExtension.vendor_available) {
    hints.push(
      `Vendor schema for extension '${enrichedExtension.name}' is unresolvable. The integration type may be deprecated. Consider recreating the extension with a supported schema.`,
    );
  }
  if (diagnosis.root_cause === "HEALTHY") {
    hints.push(
      `Extension '${enrichedExtension.name}' appears healthy. The P2 outage may be caused by upstream service issues or transient delivery failures not captured in the current extension state.`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void ExtensionHealthDiagnosisInput;
