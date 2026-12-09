// Blast-radius cost model (documented, configurable — illustrative defaults, not facts).
//   value(service)       = resources(service) × usd_per_resource(service) × (write ? 1 : read_only_factor)
//   policy blast radius  = Σ value over services reachable via flagged statements (0 if attached to no principal)
//   account blast radius = Σ over the union of reachable services (max access level per service)
//   expected annual loss = blast × (1 − (1 − p)^principals)
import type { CostModel } from "@hugr-datadog/shared/protocol";
import type { CostModelResolved } from "./schema.js";

/** Illustrative per-resource exposure defaults (USD). Override via cost_model.per_resource_usd. */
export const DEFAULT_USD_PER_RESOURCE: Record<string, number> = {
  s3: 5_000,
  rds: 20_000,
  dynamodb: 8_000,
  secretsmanager: 10_000,
  kms: 15_000,
  ec2: 2_000,
  lambda: 1_000,
  iam: 25_000,
  eks: 20_000,
  ecr: 2_000,
};

export const DEFAULT_UNIVERSE = Object.keys(DEFAULT_USD_PER_RESOURCE);

export interface CostCtx {
  model: CostModelResolved;
  inventory: Record<string, number> | undefined;
  assumedServices: Set<string>;
}

export function universe(inventory: Record<string, number> | undefined): string[] {
  return [...new Set([...DEFAULT_UNIVERSE, ...Object.keys(inventory ?? {})])].sort();
}

export function serviceValue(svc: string, access: { write: boolean; specificArns: number | null }, c: CostCtx): number {
  const usd = c.model.per_resource_usd?.[svc] ?? DEFAULT_USD_PER_RESOURCE[svc] ?? c.model.default_per_resource_usd;
  let count = c.inventory?.[svc];
  if (count === undefined) {
    count = c.model.default_resources_per_service;
    c.assumedServices.add(svc);
  }
  if (access.specificArns !== null) count = Math.min(count, access.specificArns);
  return count * usd * (access.write ? 1 : c.model.read_only_factor);
}

export function expectedLoss(blast: number, principals: number, p: number): number {
  return Math.round(blast * (1 - Math.pow(1 - p, Math.max(0, principals))));
}

export function describeModel(c: CostCtx): CostModel {
  const params: Record<string, number> = {
    default_per_resource_usd: c.model.default_per_resource_usd,
    default_resources_per_service: c.model.default_resources_per_service,
    read_only_factor: c.model.read_only_factor,
    compromise_probability_per_principal: c.model.compromise_probability_per_principal,
  };
  for (const [k, v] of Object.entries({ ...DEFAULT_USD_PER_RESOURCE, ...(c.model.per_resource_usd ?? {}) })) params[`usd_per_resource.${k}`] = v;
  for (const [k, v] of Object.entries(c.inventory ?? {})) params[`inventory.${k}`] = v;
  return {
    name: "reachable_resource_exposure_v1",
    assumptions: [
      "Dollar figures are a model output, not a measured loss: resources × configurable per-resource exposure value.",
      "Per-resource USD values are illustrative defaults unless supplied in cost_model.per_resource_usd.",
      c.assumedServices.size ? `Resource counts ASSUMED (${c.model.default_resources_per_service}/service) for: ${[...c.assumedServices].sort().join(", ")} — pass resource_inventory for real counts.` : "Resource counts supplied by caller (resource_inventory).",
      'Action "*", NotAction and privilege-escalation paths are treated as admin-equivalent (every service in the universe).',
      "Read-only access counts read_only_factor of the value; policies attached to no principal have $0 blast radius (latent risk).",
      "Expected annual loss = blast × (1 − (1 − p)^principals) with p = compromise_probability_per_principal.",
    ],
    parameters: params,
  };
}
