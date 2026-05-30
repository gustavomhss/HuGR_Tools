import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { ExtensionSetupTemplateInput } from "./schema.js";
import type {
  ExtensionSetupTemplateParams,
  VendorItem,
  ServiceItem,
  ExtensionItem,
  VendorsResponse,
  ServicesResponse,
  ExtensionsResponse,
  ExtensionResponse,
  TemplateExtension,
  CreationPackage,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchVendors(
  ctx: ToolContext<PagerDutyClient>,
  params: ExtensionSetupTemplateParams,
): Promise<VendorItem[]> {
  const resp = await ctx.provider.get<VendorsResponse>("/vendors", {
    query: params.vendor_name,
  });
  return resp.vendors ?? [];
}

async function fetchServices(ctx: ToolContext<PagerDutyClient>): Promise<ServiceItem[]> {
  const resp = await ctx.provider.get<ServicesResponse>("/services", {
    limit: "100",
  });
  return resp.services ?? [];
}

async function fetchExtensions(
  ctx: ToolContext<PagerDutyClient>,
  params: { serviceId: string; limit: number },
): Promise<ExtensionItem[]> {
  try {
    const resp = await ctx.provider.get<ExtensionsResponse>("/extensions", {
      extension_object_id: params.serviceId,
      limit: String(params.limit),
    });
    return resp.extensions ?? [];
  } catch {
    return [];
  }
}

async function fetchExtension(
  ctx: ToolContext<PagerDutyClient>,
  id: string,
): Promise<ExtensionResponse | null> {
  try {
    return await ctx.provider.get<ExtensionResponse>(`/extensions/${id}`);
  } catch {
    return null;
  }
}

// ─── Format helpers ──────────────────────────────────────────────

function buildServicesTable(ref: ServiceItem, target: ServiceItem): string {
  const headers = ["Role", "Service Name", "Service ID", "Status"];
  const rows: Record<string, string>[] = [
    { "Role": "Reference", "Service Name": ref.name, "Service ID": ref.id, "Status": ref.status },
    { "Role": "Target", "Service Name": target.name, "Service ID": target.id, "Status": target.status },
  ];
  return formatCSV(headers, rows);
}

function buildVendorSchemasTable(vendors: VendorItem[]): string {
  const headers = ["Vendor ID", "Vendor Name", "Description"];
  const rows: Record<string, string>[] = vendors.map((v) => ({
    "Vendor ID": v.id,
    "Vendor Name": v.name,
    "Description": v.description ?? "",
  }));
  return formatCSV(headers, rows);
}

function buildTemplateSection(tmpl: TemplateExtension | null): string {
  if (!tmpl) return "No template available.";
  return [
    `Extension Schema ID: ${tmpl.extension_schema_id}`,
    `Schema Summary: ${tmpl.extension_schema_summary}`,
    `Endpoint URL Template: ${tmpl.endpoint_url_template}`,
    `Config Template: ${JSON.stringify(tmpl.config_template)}`,
    `Target Extension Objects: ${JSON.stringify(tmpl.target_extension_objects)}`,
  ].join("\n");
}

function buildPackageSection(pkg: CreationPackage): string {
  const vendorIds = pkg.vendor_schemas.map((v) => v.id).join(", ");
  const lines = [
    `Reference Service: ${pkg.reference_service.name} (${pkg.reference_service.id})`,
    `Target Service: ${pkg.target_service.name} (${pkg.target_service.id})`,
    `Reference Extensions Count: ${pkg.reference_extensions_count}`,
    `Vendor Schema IDs: ${vendorIds}`,
    `Template Available: ${pkg.template_extension !== null ? "yes" : "no"}`,
  ];
  if (pkg.template_extension) {
    lines.push(`Extension Schema ID: ${pkg.template_extension.extension_schema_id}`);
    lines.push(
      `Target Objects: ${JSON.stringify(pkg.template_extension.target_extension_objects)}`,
    );
  }
  return lines.join("\n");
}

function buildHints(
  matchedVendors: VendorItem[],
  matchedExtensions: ExtensionItem[],
  templateExtension: TemplateExtension | null,
  params: ExtensionSetupTemplateParams,
): string[] {
  const hints: string[] = [
    "Extension creation requires the vendor schema ID (extension_schema_id) and target service ID. Both are included in the creation package output.",
    "Extension configs may include authentication tokens or webhook URLs that must be updated for the new service before the creation payload is submitted.",
    "The config_template field is an opaque object whose structure varies by vendor type. Review and adjust it for the target service before use.",
  ];
  if (matchedExtensions.length === 0) {
    hints.push(
      `No extensions of type '${params.vendor_name}' found on reference service '${params.reference_service_name}'. The reference service may not have this integration configured — extension creation package will lack a template config.`,
    );
  }
  if (templateExtension === null && matchedExtensions.length > 0) {
    hints.push(
      "Could not retrieve full extension template config. Use the vendor schema ID from the Matched Vendor Schemas table to manually construct the extension creation payload.",
    );
  }
  if (matchedVendors.length > 1) {
    hints.push(
      `${matchedVendors.length} vendors matched '${params.vendor_name}'. The first match is used for template lookup. Review all vendor IDs in the Matched Vendor Schemas table to ensure correct selection.`,
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const extensionSetupTemplateHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ExtensionSetupTemplateParams;
  validateRequiredString(params.vendor_name, "vendor_name");
  validateRequiredString(params.reference_service_name, "reference_service_name");
  validateRequiredString(params.target_service_name, "target_service_name");

  // Step 1: Fetch vendors + services in parallel (both CRITICAL)
  const [vendorsResult, servicesResult] = await Promise.allSettled([
    fetchVendors(ctx, params),
    fetchServices(ctx),
  ]);

  if (vendorsResult.status === "rejected") throw vendorsResult.reason;
  if (servicesResult.status === "rejected") throw servicesResult.reason;

  const allVendors = vendorsResult.value;
  const allServices = servicesResult.value;

  // t1 — filter matched vendors
  const matchedVendors = allVendors.filter((v) =>
    v.name.toLowerCase().includes(params.vendor_name.toLowerCase()),
  );
  if (matchedVendors.length === 0) {
    throw noDataError("Vendor", `matching '${params.vendor_name}'`);
  }

  // t2 — resolve reference and target services
  const referenceService = allServices.find((s) =>
    s.name.toLowerCase().includes(params.reference_service_name.toLowerCase()),
  );
  const targetService = allServices.find((s) =>
    s.name.toLowerCase().includes(params.target_service_name.toLowerCase()),
  );
  if (!referenceService) {
    throw noDataError("Service", `reference service '${params.reference_service_name}'`);
  }
  if (!targetService) {
    throw noDataError("Service", `target service '${params.target_service_name}'`);
  }

  // Step 2: c3 — fetch extensions for reference service
  const extensions = await fetchExtensions(ctx, {
    serviceId: referenceService.id,
    limit: params.limit,
  });

  // t3 — filter extensions matching matched vendors
  const vendorIds = new Set(matchedVendors.map((v) => v.id));
  const matchedExtensions = extensions.filter((e) => vendorIds.has(e.extension_schema.id));

  // Step 3: c4 — fetch full extension detail (ENRICHMENT — degrade if fails)
  let templateExtension: TemplateExtension | null = null;
  if (matchedExtensions.length > 0) {
    const extDetail = await fetchExtension(ctx, matchedExtensions[0]!.id);
    if (extDetail?.extension) {
      // t4 — build template extension
      templateExtension = {
        extension_schema_id: extDetail.extension.extension_schema.id,
        extension_schema_summary: extDetail.extension.extension_schema.summary,
        endpoint_url_template: extDetail.extension.endpoint_url,
        config_template: extDetail.extension.config,
        target_extension_objects: [
          { id: targetService.id, type: "service_reference", name: targetService.name },
        ],
      };
    }
  }

  // t5 — compose creation package
  const creationPackage: CreationPackage = {
    vendor_schemas: matchedVendors.map((v) => ({
      id: v.id,
      name: v.name,
      description: v.description,
    })),
    reference_service: {
      id: referenceService.id,
      name: referenceService.name,
      status: referenceService.status,
    },
    target_service: {
      id: targetService.id,
      name: targetService.name,
      status: targetService.status,
    },
    reference_extensions_count: matchedExtensions.length,
    template_extension: templateExtension,
  };

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = matchedVendors.length;
  const shownVendors = matchedVendors.slice(0, maxResults);

  const contextLine = `Extension setup template for '${params.target_service_name}' using '${params.vendor_name}' from reference service '${params.reference_service_name}'. Found ${matchedExtensions.length} extension(s) on reference service.`;

  const content = [
    contextLine,
    "",
    "## Services",
    buildServicesTable(referenceService, targetService),
    "",
    "## Matched Vendor Schemas",
    buildVendorSchemasTable(shownVendors),
    "",
    "## Extension Template Configuration",
    buildTemplateSection(templateExtension),
    "",
    "## Extension Creation Package",
    buildPackageSection(creationPackage),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shownVendors.length,
    0,
  );

  // Step 5: Hints
  const hints = buildHints(matchedVendors, matchedExtensions, templateExtension, params);

  return { content: trimmed, hints, pagination };
};

void ExtensionSetupTemplateInput;
