// SS-026: Tool 11 — dependency_map (PRO tier)
// 2 APIs: Service Catalog (dependency graph), Monitors (health per dependency)
// BFS traversal with circular detection, YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DependencyMapParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";

type HealthStatus = "HEALTHY" | "DEGRADED" | "CRITICAL" | "UNKNOWN";

interface ServiceEntry {
  name: string;
  dependencies: string[];
  team?: string;
}

interface DependencyNode {
  service: string;
  health: HealthStatus;
  dependencies?: DependencyNode[];
}

interface MonitorState {
  name: string;
  status: string;
}

export const dependencyMapHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as DependencyMapParams;
  const service = params.service;
  const depth = params.depth ?? 2;
  const env = params.environment ?? "production";
  const includeHealth = params.include_health ?? true;

  // Step 1: Fetch service catalog to build the full dependency graph
  const catalog = await fetchServiceCatalog(ctx);

  // Verify requested service exists in catalog
  const serviceEntry = catalog.get(service);
  if (!serviceEntry) {
    const available = [...catalog.keys()].slice(0, 10);
    throw noDataError(service, `catalog (${available.length > 0 ? `available: ${available.join(", ")}` : "no services found"})`);
  }

  // Step 2: Build reverse dependency map (downstream: who depends on this service)
  const reverseMap = buildReverseMap(catalog);

  // Step 3: Traverse upstream and downstream with circular detection
  const circularDeps: string[] = [];

  const upstream = traverseUpstream(service, catalog, depth, new Set(), circularDeps);
  const downstream = traverseDownstream(service, reverseMap, catalog, depth, new Set(), circularDeps);

  // Step 4: If include_health, fetch monitor status for all discovered services
  const allServices = collectServiceNames(upstream, downstream, service);
  let healthMap: Map<string, HealthStatus> = new Map();

  if (includeHealth) {
    healthMap = await fetchHealthForServices(ctx, allServices);
  }

  // Step 5: Annotate trees with health status
  annotateHealth(upstream, healthMap);
  annotateHealth(downstream, healthMap);

  // Step 6: Build YAML output structure
  const totalUpstream = countNodes(upstream);
  const totalDownstream = countNodes(downstream);
  const unhealthyCount = [...healthMap.entries()].filter(
    ([, status]) => status === "DEGRADED" || status === "CRITICAL",
  ).length;

  const outputData: Record<string, unknown> = {
    service,
    environment: env,
    depth,
    upstream: upstream.length > 0 ? nodesToPlainObjects(upstream) : [],
    downstream: downstream.length > 0 ? nodesToPlainObjects(downstream) : [],
    circular_dependencies: circularDeps.length > 0 ? circularDeps : [],
    summary: {
      total_upstream: totalUpstream,
      total_downstream: totalDownstream,
      unhealthy: unhealthyCount,
    },
  };

  const yamlContent = formatYAML(outputData);

  // Build hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(`${totalUpstream} upstream and ${totalDownstream} downstream dependencies found (depth ${depth})`);

  if (unhealthyCount > 0) {
    const unhealthyNames = [...healthMap.entries()]
      .filter(([, status]) => status === "DEGRADED" || status === "CRITICAL")
      .map(([name]) => name);
    hints.push(`${unhealthyCount} unhealthy dependency(ies): ${unhealthyNames.join(", ")}`);
  }

  if (circularDeps.length > 0) {
    hints.push(`${circularDeps.length} circular dependency(ies) detected: ${circularDeps.join(", ")}`);
  }

  if (!includeHealth) {
    hints.push("Health status omitted — set include_health=true to see monitor-based health");
  }

  const content = `# dependency_map response\n\n${yamlContent}`;
  const budget = getTokenBudget("concise", ctx.env);
  const totalItems = totalUpstream + totalDownstream;
  const { content: finalContent, pagination } = enforceTokenBudget(
    content,
    budget,
    totalItems,
    totalItems,
    0,
  );

  return { content: finalContent, hints, pagination };
};

// --- Data fetchers ---

async function fetchServiceCatalog(ctx: ToolContext<DatadogClient>): Promise<Map<string, ServiceEntry>> {
  const raw = await ctx.provider.getServiceCatalog() as {
    data?: Array<{
      attributes?: {
        schema?: {
          "dd-service"?: string;
          integrations?: { dependencies?: string[] };
          team?: string;
        };
      };
    }>;
  };

  const catalog = new Map<string, ServiceEntry>();

  for (const item of raw.data ?? []) {
    const schema = item.attributes?.schema;
    if (!schema) continue;

    const name = schema["dd-service"];
    if (!name) continue;

    catalog.set(name, {
      name,
      dependencies: schema.integrations?.dependencies ?? [],
      team: schema.team,
    });
  }

  return catalog;
}

function buildReverseMap(catalog: Map<string, ServiceEntry>): Map<string, string[]> {
  const reverseMap = new Map<string, string[]>();

  for (const [serviceName, entry] of catalog) {
    for (const dep of entry.dependencies) {
      const existing = reverseMap.get(dep) ?? [];
      existing.push(serviceName);
      reverseMap.set(dep, existing);
    }
  }

  return reverseMap;
}

// --- BFS traversal ---

function traverseUpstream(
  service: string,
  catalog: Map<string, ServiceEntry>,
  maxDepth: number,
  visited: Set<string>,
  circularDeps: string[],
): DependencyNode[] {
  if (maxDepth <= 0) return [];

  const entry = catalog.get(service);
  if (!entry) return [];

  visited.add(service);

  const nodes: DependencyNode[] = [];

  for (const dep of entry.dependencies) {
    if (visited.has(dep)) {
      // Circular dependency detected
      const cycle = `${service} -> ${dep}`;
      if (!circularDeps.includes(cycle)) {
        circularDeps.push(cycle);
      }
      continue;
    }

    const childVisited = new Set(visited);
    const children = traverseUpstream(dep, catalog, maxDepth - 1, childVisited, circularDeps);

    const node: DependencyNode = {
      service: dep,
      health: "UNKNOWN",
    };

    if (children.length > 0) {
      node.dependencies = children;
    }

    nodes.push(node);
  }

  return nodes;
}

function traverseDownstream(
  service: string,
  reverseMap: Map<string, string[]>,
  catalog: Map<string, ServiceEntry>,
  maxDepth: number,
  visited: Set<string>,
  circularDeps: string[],
): DependencyNode[] {
  if (maxDepth <= 0) return [];

  visited.add(service);

  const dependents = reverseMap.get(service) ?? [];
  const nodes: DependencyNode[] = [];

  for (const dep of dependents) {
    if (visited.has(dep)) {
      // Circular dependency detected
      const cycle = `${service} <- ${dep}`;
      if (!circularDeps.includes(cycle)) {
        circularDeps.push(cycle);
      }
      continue;
    }

    const childVisited = new Set(visited);
    const children = traverseDownstream(dep, reverseMap, catalog, maxDepth - 1, childVisited, circularDeps);

    const node: DependencyNode = {
      service: dep,
      health: "UNKNOWN",
    };

    if (children.length > 0) {
      node.dependencies = children;
    }

    nodes.push(node);
  }

  return nodes;
}

// --- Health fetching ---

function collectServiceNames(
  upstream: DependencyNode[],
  downstream: DependencyNode[],
  rootService: string,
): string[] {
  const names = new Set<string>();
  names.add(rootService);

  function walk(nodes: DependencyNode[]): void {
    for (const node of nodes) {
      names.add(node.service);
      if (node.dependencies) {
        walk(node.dependencies);
      }
    }
  }

  walk(upstream);
  walk(downstream);

  return [...names];
}

async function fetchHealthForServices(
  ctx: ToolContext<DatadogClient>,
  services: string[],
): Promise<Map<string, HealthStatus>> {
  const healthMap = new Map<string, HealthStatus>();

  // Fetch monitors for all services in parallel
  const results = await Promise.allSettled(
    services.map((svc) => fetchMonitorsForService(ctx, svc)),
  );

  for (let i = 0; i < services.length; i++) {
    const svc = services[i]!;
    const result = results[i]!;

    if (result.status === "fulfilled") {
      healthMap.set(svc, deriveHealth(result.value));
    } else {
      healthMap.set(svc, "UNKNOWN");
    }
  }

  return healthMap;
}

async function fetchMonitorsForService(
  ctx: ToolContext<DatadogClient>,
  service: string,
): Promise<MonitorState[]> {
  const raw = (await ctx.provider.getMonitors(`service:${service}`)) as Array<{
    name?: string;
    overall_state?: string;
  }>;

  return (Array.isArray(raw) ? raw : []).map((m) => ({
    name: m.name ?? "unknown",
    status: (m.overall_state ?? "OK").toUpperCase(),
  }));
}

function deriveHealth(monitors: MonitorState[]): HealthStatus {
  if (monitors.length === 0) return "UNKNOWN";

  const hasCritical = monitors.some(
    (m) => m.status === "CRITICAL" || m.status === "ALERT",
  );
  if (hasCritical) return "CRITICAL";

  const hasWarn = monitors.some(
    (m) => m.status === "WARN" || m.status === "WARNING",
  );
  if (hasWarn) return "DEGRADED";

  return "HEALTHY";
}

// --- Tree helpers ---

function annotateHealth(
  nodes: DependencyNode[],
  healthMap: Map<string, HealthStatus>,
): void {
  for (const node of nodes) {
    node.health = healthMap.get(node.service) ?? "UNKNOWN";
    if (node.dependencies) {
      annotateHealth(node.dependencies, healthMap);
    }
  }
}

function countNodes(nodes: DependencyNode[]): number {
  let count = 0;
  for (const node of nodes) {
    count += 1;
    if (node.dependencies) {
      count += countNodes(node.dependencies);
    }
  }
  return count;
}

function nodesToPlainObjects(
  nodes: DependencyNode[],
): Array<Record<string, unknown>> {
  return nodes.map((node) => {
    const obj: Record<string, unknown> = {
      service: node.service,
      health: node.health,
    };
    if (node.dependencies && node.dependencies.length > 0) {
      obj.dependencies = nodesToPlainObjects(node.dependencies);
    }
    return obj;
  });
}
