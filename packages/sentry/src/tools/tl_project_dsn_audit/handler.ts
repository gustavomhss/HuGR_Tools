// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { ProjectDsnAuditInput } from "./schema.js";
import type {
  ProjectDsnAuditParams,
  OrgDetail,
  ProjectSummary,
  ProjectDetail,
  ClientKey,
  AnnotatedKey,
  AuditRecord,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchOrganization(ctx: ToolContext<SentryClient>, orgSlug: string): Promise<OrgDetail> {
  return ctx.provider.get<OrgDetail>(`/organizations/${orgSlug}/`);
}

async function fetchProjects(ctx: ToolContext<SentryClient>, orgSlug: string): Promise<ProjectSummary[]> {
  return ctx.provider.get<ProjectSummary[]>(`/organizations/${orgSlug}/projects/`);
}

async function fetchProjectDetail(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  projectSlug: string,
): Promise<ProjectDetail> {
  return ctx.provider.get<ProjectDetail>(`/projects/${orgSlug}/${projectSlug}/`);
}

async function fetchProjectKeys(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  projectSlug: string,
): Promise<ClientKey[]> {
  return ctx.provider.get<ClientKey[]>(`/projects/${orgSlug}/${projectSlug}/keys/`);
}

// ─── Derive / Compute helpers ────────────────────────────────────

function parseDsn(dsnString: string): { parsedProjectId: string; parsedPublicKey: string } {
  let url: URL;
  try {
    url = new URL(dsnString);
  } catch {
    throw new Error("Invalid DSN format: expected https://{key}@{host}/{project_id}");
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const parsedProjectId = segments[segments.length - 1] ?? "";
  const parsedPublicKey = url.username;
  if (!parsedProjectId || !parsedPublicKey) {
    throw new Error("Invalid DSN format: expected https://{key}@{host}/{project_id}");
  }
  return { parsedProjectId, parsedPublicKey };
}

function annotateKeys(
  keys: ClientKey[],
  parsedPublicKey: string,
  compromisedDsn: string,
): AnnotatedKey[] {
  const annotated: AnnotatedKey[] = keys.map((key) => {
    const isCompromised =
      key.dsn.public === parsedPublicKey || compromisedDsn.startsWith(key.dsn.public);
    return { ...key, isCompromised, compromiseStatus: isCompromised ? "COMPROMISED" : "OK" };
  });
  return annotated.sort((a, b) => {
    if (a.isCompromised !== b.isCompromised) return a.isCompromised ? -1 : 1;
    return new Date(a.dateCreated).getTime() - new Date(b.dateCreated).getTime();
  });
}

function buildAuditRecord(
  org: OrgDetail,
  matchedProject: ProjectSummary,
  projectDetail: ProjectDetail | null,
  annotatedKeys: AnnotatedKey[],
  compromisedDsn: string,
): AuditRecord {
  const ownerTeams = projectDetail?.teams?.map((t) => t.name) ?? [];
  const compromisedKey = annotatedKeys.find((k) => k.isCompromised);
  return {
    timestamp: new Date().toISOString(),
    organizationSlug: org.slug,
    organizationName: org.name,
    projectId: matchedProject.id,
    projectSlug: matchedProject.slug,
    projectName: matchedProject.name,
    platform: matchedProject.platform,
    ownerTeams,
    compromisedDsn,
    compromisedKeyLabel: compromisedKey?.label ?? "UNKNOWN",
    compromisedKeyCount: annotatedKeys.filter((k) => k.isCompromised).length,
    totalKeys: annotatedKeys.length,
    incidentContext: "P1 DSN Key Rotation Audit",
  };
}

function buildMatchedProjectSection(project: ProjectSummary): string {
  return [
    "## Matched Project",
    `Project ID: ${project.id}`,
    `Project Name: ${project.name}`,
    `Slug: ${project.slug}`,
    `Platform: ${project.platform}`,
    `Status: ${project.status}`,
    `Date Created: ${project.dateCreated}`,
  ].join("\n");
}

function buildAuditSection(record: AuditRecord): string {
  return [
    "## Audit Trail Record",
    `Timestamp: ${record.timestamp}`,
    `Incident Context: ${record.incidentContext}`,
    `Organization Slug: ${record.organizationSlug}`,
    `Organization Name: ${record.organizationName}`,
    `Project ID: ${record.projectId}`,
    `Project Slug: ${record.projectSlug}`,
    `Project Name: ${record.projectName}`,
    `Platform: ${record.platform}`,
    `Owner Teams: ${record.ownerTeams.length > 0 ? record.ownerTeams.join(", ") : "None"}`,
    `Compromised DSN: ${record.compromisedDsn}`,
    `Compromised Key Label: ${record.compromisedKeyLabel}`,
    `Compromised Key Count: ${record.compromisedKeyCount}`,
    `Total Keys: ${record.totalKeys}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const projectDsnAuditHandler = async (
  rawParams: ProjectDsnAuditParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "compromised_dsn");
  const params = rawParams as unknown as ProjectDsnAuditParams;

  // ── Step 1: Fetch sequential (c1 → c2) ──────────────────────
  const org = await fetchOrganization(ctx, params.organization_slug);
  const projects = await fetchProjects(ctx, params.organization_slug);

  // ── Step 2: Transform t1 + t2 ───────────────────────────────
  const { parsedProjectId, parsedPublicKey } = parseDsn(params.compromised_dsn);

  const matchedProject = projects.find((p) => p.id === parsedProjectId);
  if (!matchedProject) {
    throw noDataError(
      "Project",
      `No project found with ID ${parsedProjectId} extracted from compromised DSN — verify the org slug and DSN value`,
    );
  }

  // ── Step 3: Fetch c3 + c4 in parallel ───────────────────────
  const [r3, r4] = await Promise.allSettled([
    fetchProjectDetail(ctx, params.organization_slug, matchedProject.slug),
    fetchProjectKeys(ctx, params.organization_slug, matchedProject.slug),
  ]);

  if (r4.status === "rejected") throw r4.reason as Error;
  const keys = r4.value;

  const degraded: string[] = [];
  const projectDetail = r3.status === "fulfilled" ? r3.value : null;
  if (r3.status === "rejected") degraded.push("ProjectEnrichment");

  // ── Step 4: Transform t3 + t4 ───────────────────────────────
  const annotatedKeys = annotateKeys(keys, parsedPublicKey, params.compromised_dsn);
  const auditRecord = buildAuditRecord(
    org,
    matchedProject,
    projectDetail,
    annotatedKeys,
    params.compromised_dsn,
  );

  // ── Step 5: Format output ────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = annotatedKeys.length;
  const shown = annotatedKeys.slice(0, maxResults);

  const headers = ["Label", "DSN (Public)", "Compromise Status", "Active", "Date Created"];
  const rows: Record<string, string>[] = shown.map((k) => ({
    "Label": k.label,
    "DSN (Public)": k.dsn.public,
    "Compromise Status": k.compromiseStatus,
    "Active": String(k.isActive),
    "Date Created": k.dateCreated,
  }));

  const contextLine =
    `Org: ${params.organization_slug} | DSN traced to project '${matchedProject.name}' | ` +
    `${total} key(s) found, ${auditRecord.compromisedKeyCount} compromised`;

  const content = [
    contextLine,
    "",
    buildMatchedProjectSection(matchedProject),
    "",
    `## Client Keys Audit\n${formatCSV(headers, rows)}`,
    "",
    buildAuditSection(auditRecord),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // ── Step 6: Hints ────────────────────────────────────────────
  const hints: string[] = [
    "Sentry DSN format: https://{public_key}@{ingest_host}/{project_id} — the numeric project ID is the last path segment of the DSN URL",
    "Rotate or revoke a compromised key immediately via the Sentry UI: Project Settings → Client Keys → Revoke",
    "Revoking a DSN key immediately stops event ingestion from any SDK configured with that key — coordinate with the engineering team before revoking to avoid dropping valid events",
    "Each project can have multiple active client keys; review all keys during a P1 rotation event to ensure no additional exposure",
  ];

  if (auditRecord.compromisedKeyCount > 0) {
    hints.push(
      `Compromised key '${auditRecord.compromisedKeyLabel}' identified — rotate or revoke this key immediately to stop ongoing data exposure`,
    );
  }
  if (auditRecord.compromisedKeyCount === 0) {
    hints.push(
      `No key in project '${matchedProject.name}' matched the public key extracted from the compromised DSN — the DSN may belong to a different org, or the key may already have been revoked`,
    );
  }
  if (auditRecord.totalKeys > 1) {
    hints.push(
      `${auditRecord.totalKeys} client keys exist for this project — review all keys during rotation to confirm no additional keys are exposed`,
    );
  }
  if (auditRecord.ownerTeams.length === 0) {
    hints.push(
      `No owning team found for project '${matchedProject.name}' — escalate directly to the platform lead for rotation coordination`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void ProjectDsnAuditInput;
