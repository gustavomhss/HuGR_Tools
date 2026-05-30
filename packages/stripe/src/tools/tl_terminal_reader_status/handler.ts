import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TerminalReaderStatusInput } from "./schema.js";
import type {
  TerminalReaderStatusParams,
  TerminalReaderResponse,
  TerminalReadersListResponse,
  ReaderDetail,
  LocationReader,
  EnrichedStatus,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchReader(
  ctx: ToolContext<StripeClient>,
  params: TerminalReaderStatusParams,
): Promise<TerminalReaderResponse> {
  return ctx.provider.get<TerminalReaderResponse>(`/v1/terminal/readers/${params.reader_id}`);
}

async function fetchLocationReaders(
  ctx: ToolContext<StripeClient>,
  params: TerminalReaderStatusParams,
  reader: TerminalReaderResponse,
): Promise<LocationReader[]> {
  const queryParams: Record<string, string> = {};
  const locationId = params.location_id ?? reader.location;
  if (locationId) queryParams["location"] = locationId;
  if (params.status_filter) queryParams["status"] = params.status_filter;
  queryParams["limit"] = String(params.limit ?? 100);
  const response = await ctx.provider.get<TerminalReadersListResponse>(
    "/v1/terminal/readers",
    queryParams,
  );
  return (response.data ?? []).map((r) => ({
    id: r.id,
    status: r.status,
    label: r.label,
    device_type: r.device_type,
    serial_number: r.serial_number,
    last_seen_at: r.last_seen_at,
  }));
}

// ─── Compute / Derive helpers ────────────────────────────────────

/** Normalize last_seen_at to Unix seconds — simulated readers may return milliseconds */
function normalizeLastSeenAt(ts: number | null): number | null {
  if (ts === null || ts === 0) return null;
  // If value > 1e12, it's milliseconds (simulated readers quirk); convert to seconds
  return ts > 1e12 ? Math.floor(ts / 1000) : ts;
}

function computeOfflineDuration(reader: TerminalReaderResponse): number | null {
  if (reader.status === "offline") {
    const lastSeen = normalizeLastSeenAt(reader.last_seen_at);
    if (lastSeen !== null) {
      return Math.floor((Math.floor(Date.now() / 1000) - lastSeen) / 60);
    }
  }
  return null;
}

function deriveRecommendation(status: string, offlineDurationMinutes: number | null): string {
  if (status === "offline") {
    if (offlineDurationMinutes !== null && offlineDurationMinutes > 10) {
      return "Reader offline >10 min — activate available backup reader if present";
    }
    return "Reader offline — attempt restart or swap";
  }
  return "Reader is online — no action required";
}

function computeEnrichedStatus(
  reader: TerminalReaderResponse,
  locationReaders: LocationReader[],
): EnrichedStatus {
  const offlineDurationMinutes = computeOfflineDuration(reader);
  const sorted = [...locationReaders].sort((a, b) => {
    const statusCmp = a.status.localeCompare(b.status);
    return statusCmp !== 0 ? statusCmp : a.label.localeCompare(b.label);
  });
  const onlineCount = sorted.filter((r) => r.status === "online").length;
  const offlineCount = sorted.filter((r) => r.status === "offline").length;
  const totalCount = sorted.length;
  const readerDetail: ReaderDetail = {
    id: reader.id,
    status: reader.status,
    label: reader.label,
    device_type: reader.device_type,
    serial_number: reader.serial_number,
    location: reader.location,
    last_seen_at: reader.last_seen_at,
    ip_address: reader.ip_address,
    action: reader.action,
    offline_duration_minutes: offlineDurationMinutes,
  };
  return {
    readerDetail,
    locationReaders: sorted,
    onlineCount,
    offlineCount,
    totalCount,
    backupAvailable: onlineCount > 0,
    recommendation: deriveRecommendation(reader.status, offlineDurationMinutes),
    offlineDurationMinutes,
  };
}

function deriveLastSeenLabel(lastSeenAt: number | null): string {
  const ts = normalizeLastSeenAt(lastSeenAt);
  if (ts === null) return "N/A";
  const minutes = Math.floor((Math.floor(Date.now() / 1000) - ts) / 60);
  return String(Math.max(0, minutes));
}

function formatKvSection(enriched: EnrichedStatus): string {
  const rd = enriched.readerDetail;
  const offlineLine = rd.offline_duration_minutes !== null
    ? `${rd.offline_duration_minutes} min`
    : "N/A";
  const lastSeen = rd.last_seen_at !== null
    ? `${deriveLastSeenLabel(rd.last_seen_at)} min ago`
    : "never";
  return [
    `ID: ${rd.id}`,
    `Status: ${rd.status}`,
    `Label: ${rd.label}`,
    `Device Type: ${rd.device_type}`,
    `Serial Number: ${rd.serial_number}`,
    `Location: ${rd.location ?? "N/A"}`,
    `IP Address: ${rd.ip_address ?? "N/A"}`,
    `Last Seen: ${lastSeen}`,
    `Offline Duration: ${offlineLine}`,
    `Recommendation: ${enriched.recommendation}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const terminalReaderStatusHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "reader_id");
  const params = rawParams as unknown as TerminalReaderStatusParams;

  // Step 1: Fetch reader detail (CRITICAL — c1)
  let readerResponse: TerminalReaderResponse;
  try {
    readerResponse = await fetchReader(ctx, params);
  } catch {
    // Reader not found — list available readers and return info
    let availableReaders: LocationReader[] = [];
    try {
      const listResp = await ctx.provider.get<TerminalReadersListResponse>(
        "/v1/terminal/readers",
        { limit: "10" },
      );
      availableReaders = (listResp.data ?? []).map((r) => ({
        id: r.id,
        status: r.status,
        label: r.label,
        device_type: r.device_type,
        serial_number: r.serial_number,
        last_seen_at: r.last_seen_at,
      }));
    } catch { /* ignore */ }

    if (availableReaders.length === 0) {
      const content = [
        `Reader ${params.reader_id} not found — no terminal readers registered in this account`,
        "",
        "## Reader Status",
        `Reader ${params.reader_id} does not exist or has been deleted.`,
        "",
        "## Available Readers",
        "No terminal readers are registered in this account. Register readers via POST /v1/terminal/readers.",
      ].join("\n");
      const hints = [
        "No terminal readers found. Register a reader at a location before querying its status.",
        "Reader IDs use the prefix 'tmr_'. Location IDs use the prefix 'tml_'.",
      ];
      return { content, hints };
    }

    const headers = ["Label", "Status", "Device Type", "Serial Number"];
    const rows: Record<string, string>[] = availableReaders.map((r) => ({
      "Label": r.label,
      "Status": r.status,
      "Device Type": r.device_type,
      "Serial Number": r.serial_number,
    }));
    const content = [
      `Reader ${params.reader_id} not found — ${availableReaders.length} reader(s) available in account`,
      "",
      "## Reader Status",
      `Reader ${params.reader_id} does not exist or has been deleted.`,
      "",
      "## Available Readers",
      formatCSV(headers, rows),
    ].join("\n");
    const hints = [
      `Reader '${params.reader_id}' was not found. Use one of the available reader IDs listed above.`,
      "Reader IDs use the prefix 'tmr_'. Location IDs use the prefix 'tml_'.",
    ];
    return { content, hints };
  }
  if (!readerResponse || !readerResponse.id) {
    throw noDataError("Terminal", `reader ${params.reader_id}`);
  }

  // Step 2: Fetch location readers (ENRICHMENT — c2, depends on c1)
  let locationReaders: LocationReader[] = [];
  const degraded: string[] = [];
  try {
    locationReaders = await fetchLocationReaders(ctx, params, readerResponse);
  } catch {
    degraded.push("Terminal location readers");
  }

  // Step 3: Transform (t1 + t2 + t3)
  const enriched = computeEnrichedStatus(readerResponse, locationReaders);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enriched.locationReaders.length;
  const shown = enriched.locationReaders.slice(0, maxResults);

  const offlinePart = enriched.offlineDurationMinutes !== null
    ? ` — offline ${enriched.offlineDurationMinutes}min`
    : "";
  const contextLine =
    `Reader ${params.reader_id} is ${enriched.readerDetail.status}${offlinePart}` +
    ` | Location ${enriched.readerDetail.location ?? "N/A"}` +
    ` | ${enriched.onlineCount} online / ${enriched.offlineCount} offline across ${enriched.totalCount} readers`;

  const kvSection = `## Reader Status\n${formatKvSection(enriched)}`;

  const headers = ["Label", "Status", "Device Type", "Serial Number", "Last Seen (min ago)"];
  const rows: Record<string, string>[] = shown.map((r) => ({
    "Label": r.label,
    "Status": r.status,
    "Device Type": r.device_type,
    "Serial Number": r.serial_number,
    "Last Seen (min ago)": deriveLastSeenLabel(r.last_seen_at),
  }));

  const tableSection = shown.length > 0
    ? `## Location Readers\n${formatCSV(headers, rows)}`
    : "## Location Readers\nNo readers found at this location.";

  const content = `${contextLine}\n\n${kvSection}\n\n${tableSection}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Reader status values: 'online' = actively connected to Stripe, 'offline' = not reachable.",
    "last_seen_at is a Unix timestamp (seconds since epoch). offline_duration_minutes is derived by comparing last_seen_at to current server time.",
    "device_type values include: bbpos_wisepad3, stripe_m2, bbpos_chipper2x, bbpos_wisepos_e, stripe_s700, verifone_P400.",
    "Stripe Terminal readers must be registered at a location before appearing in /v1/terminal/readers list responses.",
  ];

  if (
    enriched.readerDetail.status === "offline" &&
    enriched.offlineDurationMinutes !== null &&
    enriched.offlineDurationMinutes > 10
  ) {
    hints.push(
      `Reader has been offline for ${enriched.offlineDurationMinutes} minutes — exceeds 10-min SLA threshold. Activate a backup reader immediately if available at this location.`,
    );
  }

  if (enriched.readerDetail.status === "offline" && !enriched.backupAvailable) {
    hints.push(
      "No online readers available at this location. Escalate to terminal operations team and consider customer-facing messaging.",
    );
  }

  if (enriched.offlineCount > 0 && enriched.offlineCount === enriched.totalCount) {
    hints.push(
      `All ${enriched.totalCount} readers at this location are offline. Full location outage — escalate immediately.`,
    );
  }

  if (enriched.readerDetail.status === "offline" && enriched.onlineCount > 0) {
    hints.push(
      `${enriched.onlineCount} backup reader(s) currently online at this location. Direct customers to an available unit.`,
    );
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void TerminalReaderStatusInput;
