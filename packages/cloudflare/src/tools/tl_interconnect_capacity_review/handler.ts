import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { InterconnectCapacityReviewInput } from "./schema.js";
import type {
  InterconnectCapacityReviewParams,
  InterconnectItem,
  SlotItem,
  CniItem,
  ServiceItem,
  CniSettings,
  EnrichedCniItem,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void InterconnectCapacityReviewInput;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchInterconnects(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<InterconnectItem[]>> {
  return ctx.provider.get<InterconnectItem[]>(
    `/accounts/${accountId}/cni/interconnects`,
    {},
  );
}

async function fetchInterconnect(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  icon: string,
): Promise<CloudflareResponse<InterconnectItem>> {
  return ctx.provider.get<InterconnectItem>(
    `/accounts/${accountId}/cni/interconnects/${icon}`,
    {},
  );
}

async function fetchSlots(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<SlotItem[]>> {
  return ctx.provider.get<SlotItem[]>(
    `/accounts/${accountId}/cni/slots`,
    {},
  );
}

async function fetchCnis(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<CniItem[]>> {
  return ctx.provider.get<CniItem[]>(
    `/accounts/${accountId}/cni/cnis`,
    {},
  );
}

async function fetchServices(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<ServiceItem[]>> {
  return ctx.provider.get<ServiceItem[]>(
    `/accounts/${accountId}/connectivity/directory/services`,
    {},
  );
}

async function fetchSettings(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<CniSettings>> {
  return ctx.provider.get<CniSettings>(
    `/accounts/${accountId}/cni/settings`,
    {},
  );
}

// ─── Section builders ─────────────────────────────────────────────

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `### ${title}\n${lines}`;
}

function buildInventorySection(interconnects: InterconnectItem[], maxRows: number): string {
  const headers = ["ID", "Name", "Status", "Port Type", "Bandwidth", "CNI Count", "Description"];
  const rows: Record<string, string>[] = interconnects.slice(0, maxRows).map((i) => ({
    "ID": i.id,
    "Name": i.name,
    "Status": i.status,
    "Port Type": i.port_type,
    "Bandwidth": String(i.bandwidth),
    "CNI Count": String((i.cni_ids ?? []).length),
    "Description": i.description,
  }));
  const csv = formatCSV(headers, rows);
  return `### Facility Interconnect Inventory\n${csv}`;
}

function buildOverloadedSection(link: InterconnectItem): string {
  const pairs: Record<string, string> = {
    "ID": link.id,
    "Name": link.name,
    "Description": link.description,
    "Facility": link.facility,
    "Status": link.status,
    "Port Type": link.port_type,
    "Bandwidth": String(link.bandwidth),
    "CNI IDs": (link.cni_ids ?? []).join(", ") || "(none)",
  };
  return buildKvSection("Overloaded Link Specifications", pairs);
}

function buildSlotsSection(slots: SlotItem[], maxRows: number): string {
  const headers = ["ID", "Name", "Port Type", "Capacity", "Available", "Description"];
  const rows: Record<string, string>[] = slots.slice(0, maxRows).map((s) => ({
    "ID": s.id,
    "Name": s.name,
    "Port Type": s.port_type,
    "Capacity": String(s.capacity),
    "Available": String(s.available),
    "Description": s.description,
  }));
  const csv = formatCSV(headers, rows);
  return `### Available Physical Slots\n${csv}`;
}

function buildCniPatternsSection(patterns: EnrichedCniItem[], maxRows: number): string {
  const headers = ["ID", "Name", "Interconnect", "Status", "Interface Address", "BGP ASN", "Description"];
  const rows: Record<string, string>[] = patterns.slice(0, maxRows).map((c) => ({
    "ID": c.id,
    "Name": c.name,
    "Interconnect": c.interconnect_name,
    "Status": c.status,
    "Interface Address": c.interface_address,
    "BGP ASN": String(c.bgp?.customer_asn ?? ""),
    "Description": c.description,
  }));
  const csv = formatCSV(headers, rows);
  return `### CNI Connection Patterns\n${csv}`;
}

function buildServicesSection(services: ServiceItem[], maxRows: number): string {
  const headers = ["ID", "Name", "Type", "Status", "Endpoint", "Description"];
  const rows: Record<string, string>[] = services.slice(0, maxRows).map((s) => ({
    "ID": s.id,
    "Name": s.name,
    "Type": s.type,
    "Status": s.status,
    "Endpoint": s.endpoint,
    "Description": s.description,
  }));
  const csv = formatCSV(headers, rows);
  return `### Connectivity Service Topology\n${csv}`;
}

function buildStandardsSection(settings: CniSettings | null): string {
  if (!settings) {
    return "### CNI Configuration Standards\n(unavailable)";
  }
  const pairs: Record<string, string> = {
    "BGP MD5 Enabled": String(settings.bgp_md5_enabled),
    "Default BGP Timer": String(settings.default_bgp_timer),
    "Auto Assign Naming": String(settings.auto_assign_naming),
    "Naming Prefix": settings.naming_prefix || "(none)",
    "HA Mode": settings.ha_mode,
    "Default Port Type": settings.default_port_type,
  };
  return buildKvSection("CNI Configuration Standards", pairs);
}

function buildHints(
  params: InterconnectCapacityReviewParams,
  availableSlots: SlotItem[],
  serviceTopology: ServiceItem[],
  cniStandards: CniSettings | null,
  overloadedLink: InterconnectItem,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Interconnect status values reflect the physical link state; confirm CNI status separately for logical connectivity.",
    "Slot availability is point-in-time; verify with the facility NOC before initiating cross-connect orders.",
    "CNI naming conventions in the standards section govern how new connections must be named for compliance.",
  ];

  if (availableSlots.length === 0) {
    hints.push(
      `No available slots found at facility '${params.facility}'. Contact the facility NOC to confirm physical port inventory.`,
    );
  }

  if (availableSlots.length > 0 && availableSlots.length < 3) {
    hints.push(
      `Only ${availableSlots.length} slot(s) available at '${params.facility}' — limited capacity for expansion; consider adjacent facilities.`,
    );
  }

  if (serviceTopology.length === 0) {
    hints.push("No connectivity services found. Service topology data unavailable for load distribution planning.");
  }

  if (cniStandards === null) {
    hints.push("CNI configuration standards could not be retrieved. Apply account default naming conventions manually.");
  }

  if (overloadedLink.cni_ids && overloadedLink.cni_ids.length > 0) {
    hints.push(
      `Overloaded link has ${overloadedLink.cni_ids.length} active CNI connection(s) that require redistribution during capacity expansion.`,
    );
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const interconnectCapacityReviewHandler = async (
  rawParams: InterconnectCapacityReviewParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as InterconnectCapacityReviewParams;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r2, r3, r4, r5, r6] = await Promise.allSettled([
    fetchInterconnects(ctx, params.account_id),
    fetchInterconnect(ctx, params.account_id, params.interconnect_id),
    fetchSlots(ctx, params.account_id),
    fetchCnis(ctx, params.account_id),
    fetchServices(ctx, params.account_id),
    fetchSettings(ctx, params.account_id),
  ]);

  if (r1.status === "rejected") throw noDataError("Interconnect", "interconnect list fetch failed");
  if (r2.status === "rejected") throw noDataError("Interconnect", "interconnect detail fetch failed");

  const allInterconnects = r1.value.result ?? [];
  const overloadedLink = r2.value.result ?? null;
  const slotsRaw = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  const cnisRaw = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  const servicesRaw = r5.status === "fulfilled" ? (r5.value.result ?? []) : [];
  const settingsRaw = r6.status === "fulfilled" ? (r6.value.result ?? null) : null;

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Slots");
  if (r4.status === "rejected") degraded.push("CNI");
  if (r5.status === "rejected") degraded.push("ConnectivityServices");
  if (r6.status === "rejected") degraded.push("Settings");

  // ── Step 2: Transform ───────────────────────────────────────
  // t1: filter interconnects by facility
  const facilityInterconnects = allInterconnects.filter(
    (i) => i.facility.toLowerCase().includes(params.facility.toLowerCase()),
  );
  if (facilityInterconnects.length === 0) throw noDataError("Interconnect", `no interconnects at facility '${params.facility}'`);

  // t2: sort by name ASC (case-insensitive)
  const sortedInterconnects = [...facilityInterconnects].sort(
    (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
  );

  // t3: extract overloaded link
  if (!overloadedLink) throw noDataError("Interconnect", `interconnect '${params.interconnect_id}' not found`);

  // t4: filter slots by facility and availability
  const availableSlots = slotsRaw.filter(
    (s) =>
      s.facility.toLowerCase().includes(params.facility.toLowerCase()) &&
      (params.include_unavailable_slots || s.available === true),
  );

  // t5: enrich CNIs with interconnect names
  const cniPatterns: EnrichedCniItem[] = cnisRaw.map((cni) => {
    const match = sortedInterconnects.find((i) => i.id === cni.interconnect_id);
    return { ...cni, interconnect_name: match?.name ?? "unknown" };
  });

  // t6: extract service topology
  const serviceTopology: ServiceItem[] = servicesRaw;

  // t7: extract CNI standards
  const cniStandards: CniSettings | null = settingsRaw;

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxRows = getMaxResults("concise");

  const contextLine = `Capacity review for facility '${params.facility}' — ${sortedInterconnects.length} interconnects found, overloaded link: ${params.interconnect_id}`;

  const sections = [
    buildInventorySection(sortedInterconnects, maxRows),
    buildOverloadedSection(overloadedLink),
    buildSlotsSection(availableSlots, maxRows),
    buildCniPatternsSection(cniPatterns, maxRows),
    buildServicesSection(serviceTopology, maxRows),
    buildStandardsSection(cniStandards),
  ];

  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const totalItems = sortedInterconnects.length;
  const shownItems = Math.min(totalItems, maxRows);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints = buildHints(
    params, availableSlots, serviceTopology, cniStandards, overloadedLink, degraded,
  );

  return { content: trimmed, hints, pagination };
};
