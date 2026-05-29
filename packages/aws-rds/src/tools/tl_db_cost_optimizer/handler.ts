import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbCostOptimizerParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  DescribeDBInstancesCommand,
  DescribeReservedDBInstancesCommand,
} from "@aws-sdk/client-rds";

export const dbCostOptimizerHandler = async (
  rawParams: DbCostOptimizerParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbCostOptimizerParams;

  const [rInstances, rReserved] = await Promise.allSettled([
    ctx.provider.rds.send(new DescribeDBInstancesCommand({ MaxRecords: Math.min(params.limit ?? 50, 100) })),
    ctx.provider.rds.send(new DescribeReservedDBInstancesCommand({})),
  ]);

  const instances = rInstances.status === "fulfilled" ? (rInstances.value.DBInstances ?? []) : [];
  if (instances.length === 0) {
    throw noDataError("DB instances", "this account/region");
  }

  const reserved = rReserved.status === "fulfilled" ? (rReserved.value.ReservedDBInstances ?? []) : [];

  // Build reserved instance coverage map
  const reservedClassCounts = new Map<string, number>();
  for (const ri of reserved) {
    if (ri.State === "active") {
      const cls = ri.DBInstanceClass ?? "";
      reservedClassCounts.set(cls, (reservedClassCounts.get(cls) ?? 0) + (ri.DBInstanceCount ?? 1));
    }
  }

  // Count on-demand by class
  const onDemandClassCounts = new Map<string, number>();
  for (const inst of instances) {
    const cls = inst.DBInstanceClass ?? "";
    onDemandClassCounts.set(cls, (onDemandClassCounts.get(cls) ?? 0) + 1);
  }

  const recommendations: Array<{ instance: string; category: string; recommendation: string; impact: string }> = [];

  // Graviton migration opportunities
  const GRAVITON_MAP: Record<string, string> = {
    "db.r5": "db.r6g", "db.r5.large": "db.r6g.large", "db.m5": "db.m6g",
    "db.t3": "db.t4g", "db.r5.xlarge": "db.r6g.xlarge", "db.m5.large": "db.m6g.large",
  };

  for (const inst of instances) {
    const id = inst.DBInstanceIdentifier ?? "";
    const cls = inst.DBInstanceClass ?? "";
    const storage = inst.AllocatedStorage ?? 0;
    const storageType = inst.StorageType ?? "";
    const multiAZ = inst.MultiAZ ?? false;

    // Graviton check
    const clsFamily = cls.split(".").slice(0, 2).join(".");
    if (GRAVITON_MAP[clsFamily]) {
      recommendations.push({
        instance: id, category: "graviton",
        recommendation: `Migrate ${cls} -> ${GRAVITON_MAP[clsFamily]} (Graviton, ~20% cheaper)`,
        impact: "HIGH",
      });
    }

    // Old generation check
    if (cls.includes("db.m4") || cls.includes("db.r4") || cls.includes("db.t2")) {
      recommendations.push({
        instance: id, category: "generation",
        recommendation: `Instance class ${cls} is previous-gen. Upgrade for better price-performance.`,
        impact: "HIGH",
      });
    }

    // gp2 -> gp3 storage migration
    if (storageType === "gp2" && storage >= 20) {
      recommendations.push({
        instance: id, category: "storage",
        recommendation: `Migrate gp2 -> gp3 storage (20% cheaper baseline, configurable IOPS/throughput)`,
        impact: "MEDIUM",
      });
    }

    // Over-provisioned storage (large allocation on small instance)
    if (cls.includes(".micro") || cls.includes(".small")) {
      if (storage > 100) {
        recommendations.push({
          instance: id, category: "right-sizing",
          recommendation: `${storage}GiB storage on ${cls} — verify storage utilization`,
          impact: "MEDIUM",
        });
      }
    }

    // Dev/test instances that could be smaller
    if (id.includes("dev") || id.includes("test") || id.includes("staging")) {
      if (cls.includes("xlarge") || cls.includes("2xlarge")) {
        recommendations.push({
          instance: id, category: "right-sizing",
          recommendation: `Non-prod instance using ${cls} — consider downsizing`,
          impact: "MEDIUM",
        });
      }
    }
  }

  // Reserved instance coverage
  const uncoveredClasses: string[] = [];
  for (const [cls, count] of onDemandClassCounts) {
    const riCount = reservedClassCounts.get(cls) ?? 0;
    if (riCount < count) {
      uncoveredClasses.push(`${cls}: ${count - riCount} on-demand (${riCount} reserved)`);
    }
  }

  const sections: string[] = [];
  sections.push("## RDS Cost Optimization Report");
  sections.push(`Instances analyzed: ${instances.length}`);
  sections.push(`Active reserved instances: ${reserved.filter(r => r.State === "active").length}`);
  sections.push(`Recommendations: ${recommendations.length}`);
  sections.push("");

  // Instance class distribution
  sections.push("## Instance Class Distribution");
  const classHeaders = ["Class", "Count", "Reserved", "OnDemand"];
  const classRows: Array<Record<string, string>> = [];
  for (const [cls, count] of [...onDemandClassCounts.entries()].sort((a, b) => b[1] - a[1])) {
    const riCount = reservedClassCounts.get(cls) ?? 0;
    classRows.push({
      Class: sanitizeForOutput(cls),
      Count: `${count}`,
      Reserved: `${riCount}`,
      OnDemand: `${Math.max(0, count - riCount)}`,
    });
  }
  sections.push(formatCSV(classHeaders, classRows));
  sections.push("");

  // Recommendations
  if (recommendations.length > 0) {
    sections.push("## Recommendations");
    const rHeaders = ["Impact", "Instance", "Category", "Recommendation"];
    const rRows = recommendations.slice(0, 20).map(r => ({
      Impact: r.impact,
      Instance: sanitizeForOutput(r.instance),
      Category: r.category,
      Recommendation: r.recommendation.slice(0, 100),
    }));
    sections.push(formatCSV(rHeaders, rRows));
  }

  if (uncoveredClasses.length > 0) {
    sections.push("");
    sections.push("## Reserved Instance Gaps");
    for (const line of uncoveredClasses) sections.push(`  ${line}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, recommendations.length, Math.min(recommendations.length, 20), 0);

  const hints: string[] = [
    "Use tl_db_reserved_instances for detailed RI inventory",
    "Use tl_db_orderable_options to find available instance classes for migration",
    "gp2 -> gp3 migration is non-disruptive and typically saves 20%",
    ...(uncoveredClasses.length > 0 ? [`${uncoveredClasses.length} instance class(es) without reserved instance coverage`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
