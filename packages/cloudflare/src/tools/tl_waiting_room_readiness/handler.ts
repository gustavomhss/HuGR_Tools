import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { WaitingRoomReadinessInput } from "./schema.js";
void WaitingRoomReadinessInput;
import type { WaitingRoomReadinessParams } from "./types.js";
import type {
  ZoneInfo,
  WaitingRoomListItem,
  WaitingRoomDetail,
  WaitingRoomEvent,
  EventWithConflict,
  HostnameAlignment,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<{ id: string; name: string; status: string; plan: { name: string } }>> {
  return ctx.provider.get<{ id: string; name: string; status: string; plan: { name: string } }>(
    `/zones/${zoneId}`,
  );
}

async function fetchWaitingRooms(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<WaitingRoomListItem[]>> {
  return ctx.provider.get<WaitingRoomListItem[]>(
    `/zones/${zoneId}/waiting_rooms`,
  );
}

async function fetchWaitingRoomDetail(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  wrId: string,
): Promise<CloudflareResponse<WaitingRoomDetail>> {
  return ctx.provider.get<WaitingRoomDetail>(
    `/zones/${zoneId}/waiting_rooms/${wrId}`,
  );
}

async function fetchWaitingRoomEvents(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  wrId: string,
): Promise<CloudflareResponse<WaitingRoomEvent[]>> {
  return ctx.provider.get<WaitingRoomEvent[]>(
    `/zones/${zoneId}/waiting_rooms/${wrId}/events`,
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function extractZoneInfo(raw: { id: string; name: string; status: string; plan: { name: string } }): ZoneInfo {
  return {
    id: raw.id,
    name: raw.name,
    status: raw.status,
    plan_name: raw.plan?.name ?? "",
  };
}

function filterMatchedRooms(
  rooms: WaitingRoomListItem[],
  hostname: string,
  path: string,
): WaitingRoomListItem[] {
  return rooms.filter(
    (r) =>
      r.host === hostname &&
      (r.path === path || r.path === "/*" || path.startsWith(r.path)),
  );
}

function computeConflictFlags(
  events: WaitingRoomEvent[],
  eventStartTime?: string,
  eventEndTime?: string,
): EventWithConflict[] {
  const withFlags: EventWithConflict[] = events.map((evt) => {
    let scheduling_conflict = false;
    if (eventStartTime && eventEndTime) {
      scheduling_conflict =
        evt.event_start_time <= eventEndTime &&
        evt.event_end_time >= eventStartTime;
    }
    return { ...evt, scheduling_conflict };
  });
  return withFlags.sort((a, b) => a.event_start_time.localeCompare(b.event_start_time));
}

function computeHostnameAlignment(
  zone: ZoneInfo,
  hostname: string,
): HostnameAlignment {
  const aligned =
    hostname === zone.name || hostname.endsWith(`.${zone.name}`);
  return {
    zone_name: zone.name,
    checked_hostname: hostname,
    aligned,
    status: aligned ? "ALIGNED" : "MISMATCH",
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildWRConfigSection(room: WaitingRoomDetail | null): string {
  const title = "## Waiting Room Configuration";
  if (!room) return `${title}\n\nNo waiting room found matching hostname and path.`;
  const lines = [
    `Name: ${room.name}`,
    `Host: ${room.host}`,
    `Path: ${room.path}`,
    `Enabled: ${room.enabled}`,
    `Mode: ${room.mode}`,
    `Total Active Users: ${room.total_active_users}`,
    `New Users/min: ${room.new_users_per_minute}`,
    `Session Duration: ${room.session_duration} minutes`,
    `JSON Response Enabled: ${room.json_response_enabled}`,
    `Queue All: ${room.queue_all}`,
    `Disable Session Renewal: ${room.disable_session_renewal}`,
    `Created: ${room.created_on}`,
    `Modified: ${room.modified_on}`,
  ];
  return `${title}\n\n${lines.join("\n")}`;
}

function buildAlignmentSection(alignment: HostnameAlignment, zone: ZoneInfo): string {
  const title = "## Zone & Hostname Alignment";
  const lines = [
    `Zone Name: ${alignment.zone_name}`,
    `Zone Status: ${zone.status}`,
    `Zone Plan: ${zone.plan_name}`,
    `Checked Hostname: ${alignment.checked_hostname}`,
    `Alignment: ${alignment.status}`,
  ];
  return `${title}\n\n${lines.join("\n")}`;
}

function buildEventsTable(events: EventWithConflict[]): string {
  const title = "## Scheduled Events";
  if (events.length === 0) return `${title}\n\nNo scheduled events found.`;
  const headers = [
    "Event Name",
    "Start Time",
    "End Time",
    "Prequeue Start",
    "Shuffle At Start",
    "Override Thresholds",
    "Conflict",
  ];
  const rows: Record<string, string>[] = events.map((e) => ({
    "Event Name": e.name,
    "Start Time": e.event_start_time,
    "End Time": e.event_end_time,
    "Prequeue Start": e.prequeue_start_time ?? "none",
    "Shuffle At Start": String(e.shuffle_at_event_start),
    "Override Thresholds": e.total_active_users != null && e.new_users_per_minute != null ? "Yes" : "No",
    "Conflict": e.scheduling_conflict ? "YES" : "no",
  }));
  return `${title}\n\n${formatCSV(headers, rows)}`;
}

function buildAllRoomsTable(rooms: WaitingRoomListItem[]): string {
  const title = "## All Waiting Rooms in Zone";
  if (rooms.length === 0) return `${title}\n\nNo waiting rooms configured in this zone.`;
  const headers = ["Name", "Host", "Path", "Enabled", "Total Active Users", "New Users/min"];
  const rows: Record<string, string>[] = rooms.map((r) => ({
    "Name": r.name,
    "Host": r.host,
    "Path": r.path,
    "Enabled": String(r.enabled),
    "Total Active Users": String(r.total_active_users),
    "New Users/min": String(r.new_users_per_minute),
  }));
  return `${title}\n\n${formatCSV(headers, rows)}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const waitingRoomReadinessHandler = async (
  rawParams: WaitingRoomReadinessParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as WaitingRoomReadinessParams;

  // Step 1: Parallel fetch c1 (zone) and c2 (waiting rooms list)
  const [zoneResult, roomsResult] = await Promise.allSettled([
    fetchZone(ctx, params.zone_id),
    fetchWaitingRooms(ctx, params.zone_id),
  ]);

  if (zoneResult.status === "rejected") throw zoneResult.reason as Error;
  if (roomsResult.status === "rejected") throw roomsResult.reason as Error;

  const zone = zoneResult.value.result;
  if (!zone) throw noDataError("zone", `zone_id ${params.zone_id}`);

  const allRooms: WaitingRoomListItem[] = roomsResult.value.result ?? [];

  // Step 2: Transform — t1, t3, t6
  const zoneInfo = extractZoneInfo(zone);
  const matchedRooms = filterMatchedRooms(allRooms, params.hostname, params.path);
  const hostnameAlignment = computeHostnameAlignment(zoneInfo, params.hostname);

  // Step 3: Conditional fetch c3 + c4 (only when a room matched)
  let targetRoom: WaitingRoomDetail | null = null;
  let events: EventWithConflict[] = [];
  const degraded: string[] = [];

  if (matchedRooms.length > 0) {
    const wrId = matchedRooms[0]!.id;

    // c3: detail — CRITICAL
    const detailResp = await fetchWaitingRoomDetail(ctx, params.zone_id, wrId);
    targetRoom = detailResp.result;

    // c4: events — ENRICHMENT, degrade gracefully
    try {
      const eventsResp = await fetchWaitingRoomEvents(ctx, params.zone_id, wrId);
      events = computeConflictFlags(eventsResp.result ?? [], params.event_start_time, params.event_end_time);
    } catch {
      degraded.push("WaitingRoomEvents");
    }
  }

  // Step 4: Assemble output sections
  const conflictCount = events.filter((e) => e.scheduling_conflict).length;

  const sections = [
    buildWRConfigSection(targetRoom),
    buildAlignmentSection(hostnameAlignment, zoneInfo),
    buildEventsTable(events),
    buildAllRoomsTable(allRooms),
  ];

  const contextLine =
    `Waiting Room readiness for ${params.hostname}${params.path} in zone ${params.zone_id}` +
    ` — ${matchedRooms.length} room(s) matched, ${events.length} event(s) found,` +
    ` ${conflictCount} scheduling conflict(s)`;

  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  // Step 5: Token budget
  const budget = getTokenBudget("concise", ctx.env);
  const totalItems = allRooms.length + events.length;
  const shownItems = totalItems;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // Step 6: Hints
  const hints: string[] = [
    "WaitingRoom mode values: 'fifo' (first-in-first-out queue), 'random' (random queue order), 'passthrough' (users bypass queue and enter immediately), 'reject' (new users are rejected when threshold exceeded)",
    "Event thresholds (total_active_users, new_users_per_minute) in a scheduled event override the base waiting room thresholds for the duration of the event window",
    "prequeue_start_time marks when visitors start being held in queue before event_start_time; a null value means no prequeue period is configured",
    "Bypass and block rules (GET /zones/{zone_id}/waiting_rooms/{waiting_room_id}/rules) are not fetched by this tool due to Tier B call budget; query them separately for VIP bypass rule auditing",
  ];

  if (matchedRooms.length === 0) {
    hints.push(
      `No waiting room found matching hostname '${params.hostname}' and path '${params.path}'.` +
      ` Review all ${allRooms.length} zone waiting room(s) in the overview table and verify host/path configuration.`,
    );
  }
  if (conflictCount > 0) {
    hints.push(
      `${conflictCount} scheduling conflict(s) detected with existing events.` +
      ` Review the highlighted rows in the Scheduled Events table and adjust the planned event window before creating the new event.`,
    );
  }
  if (targetRoom?.enabled === false) {
    hints.push(
      "Matched waiting room is currently disabled (enabled=false). It must be enabled before the event for traffic queuing to activate.",
    );
  }
  if (!hostnameAlignment.aligned) {
    hints.push(
      `Hostname '${params.hostname}' does not appear to belong to zone '${zoneInfo.name}'.` +
      ` Verify the zone assignment and confirm the hostname resolves under this zone.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
