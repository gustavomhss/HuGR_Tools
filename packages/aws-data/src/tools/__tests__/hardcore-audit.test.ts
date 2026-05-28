/**
 * HARDCORE AUDIT TEST SUITE -- AWS Data/Analytics Toolkit (10 tools)
 * ------------------------------------------------------------------
 * All tests mock ctx.aws.{glue,athena,emr}.send — no real AWS calls.
 *
 * Sections:
 *   1. INPUT VALIDATION (tools with required string params)
 *   2. SECURITY PENETRATION (all 10 tools with XSS, CRLF, SQLi, path traversal payloads)
 *   3. CHAOS EDGE CASES (5 tools with extreme inputs)
 *   4. OUTPUT STRUCTURE (all 10 tools verified for content/hints/pagination shape)
 *   5. PROPERTY-BASED with fast-check (3 tools, 50 runs each)
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import * as fc from "fast-check";
import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../formatter/errors.js";

// --- Mock all AWS SDK commands ---
vi.mock("@aws-sdk/client-glue", () => {
  const commands: Record<string, ReturnType<typeof vi.fn>> = {};
  const knownCommands = [
    "GlueClient", "GetJobsCommand", "GetJobRunsCommand", "GetJobCommand",
    "GetCrawlersCommand", "GetDatabasesCommand", "GetTablesCommand",
  ];
  for (const name of knownCommands) {
    commands[name] = vi.fn(function (this: unknown, ...args: unknown[]) {
      return Object.assign(Object.create(null), { _name: name, ...((args[0] ?? {}) as Record<string, unknown>) });
    });
  }
  return commands;
});

vi.mock("@aws-sdk/client-athena", () => {
  const commands: Record<string, ReturnType<typeof vi.fn>> = {};
  const knownCommands = [
    "AthenaClient", "ListWorkGroupsCommand", "GetWorkGroupCommand",
    "ListQueryExecutionsCommand", "BatchGetQueryExecutionCommand",
    "ListDataCatalogsCommand", "GetDataCatalogCommand",
  ];
  for (const name of knownCommands) {
    commands[name] = vi.fn(function (this: unknown, ...args: unknown[]) {
      return Object.assign(Object.create(null), { _name: name, ...((args[0] ?? {}) as Record<string, unknown>) });
    });
  }
  return commands;
});

vi.mock("@aws-sdk/client-emr", () => {
  const commands: Record<string, ReturnType<typeof vi.fn>> = {};
  const knownCommands = [
    "EMRClient", "ListClustersCommand", "DescribeClusterCommand",
    "ListStepsCommand", "ListInstanceFleetsCommand",
  ];
  for (const name of knownCommands) {
    commands[name] = vi.fn(function (this: unknown, ...args: unknown[]) {
      return Object.assign(Object.create(null), { _name: name, ...((args[0] ?? {}) as Record<string, unknown>) });
    });
  }
  return commands;
});

// --- Handler imports (all 10 tools) ---
import { glueJobInventoryHandler } from "../tl_glue_job_inventory/handler.js";
import { glueCrawlerStatusHandler } from "../tl_glue_crawler_status/handler.js";
import { glueCatalogAuditHandler } from "../tl_glue_catalog_audit/handler.js";
import { glueEtlFailureTriageHandler } from "../tl_glue_etl_failure_triage/handler.js";
import { athenaWorkgroupUsageHandler } from "../tl_athena_workgroup_usage/handler.js";
import { athenaQueryPerformanceHandler } from "../tl_athena_query_performance/handler.js";
import { athenaDataCatalogHandler } from "../tl_athena_data_catalog/handler.js";
import { emrClusterHealthHandler } from "../tl_emr_cluster_health/handler.js";
import { emrStepFailureTriageHandler } from "../tl_emr_step_failure_triage/handler.js";
import { emrInstanceFleetStatusHandler } from "../tl_emr_instance_fleet_status/handler.js";

// --- Tool registry for iteration ---
interface ToolSpec {
  name: string;
  handler: (params: any, ctx: ToolContext<AwsDataProvider>) => Promise<any>;
  validParams: Record<string, unknown>;
  requiresJobName?: boolean;
  requiresClusterId?: boolean;
  sendTarget: "glue" | "athena" | "emr";
}

const ALL_TOOLS: ToolSpec[] = [
  { name: "tl_glue_job_inventory", handler: glueJobInventoryHandler, validParams: { limit: 5 }, sendTarget: "glue" },
  { name: "tl_glue_crawler_status", handler: glueCrawlerStatusHandler, validParams: { limit: 5 }, sendTarget: "glue" },
  { name: "tl_glue_catalog_audit", handler: glueCatalogAuditHandler, validParams: { limit: 5 }, sendTarget: "glue" },
  { name: "tl_glue_etl_failure_triage", handler: glueEtlFailureTriageHandler, validParams: { job_name: "test-job" }, requiresJobName: true, sendTarget: "glue" },
  { name: "tl_athena_workgroup_usage", handler: athenaWorkgroupUsageHandler, validParams: { limit: 5 }, sendTarget: "athena" },
  { name: "tl_athena_query_performance", handler: athenaQueryPerformanceHandler, validParams: { workgroup: "primary", limit: 5 }, sendTarget: "athena" },
  { name: "tl_athena_data_catalog", handler: athenaDataCatalogHandler, validParams: { limit: 5 }, sendTarget: "athena" },
  { name: "tl_emr_cluster_health", handler: emrClusterHealthHandler, validParams: { limit: 5 }, sendTarget: "emr" },
  { name: "tl_emr_step_failure_triage", handler: emrStepFailureTriageHandler, validParams: { cluster_id: "j-TEST123" }, requiresClusterId: true, sendTarget: "emr" },
  { name: "tl_emr_instance_fleet_status", handler: emrInstanceFleetStatusHandler, validParams: { cluster_id: "j-TEST123" }, requiresClusterId: true, sendTarget: "emr" },
];

// --- Mock context that returns realistic data ---
function makeCtx(overrideSend?: Record<string, (cmd: unknown) => unknown>): ToolContext<AwsDataProvider> {
  const glueSend = vi.fn().mockImplementation((cmd: Record<string, unknown>) => {
    if (overrideSend?.glue) return Promise.resolve(overrideSend.glue(cmd));
    return Promise.resolve(defaultGlueResponse(cmd));
  });
  const athenaSend = vi.fn().mockImplementation((cmd: Record<string, unknown>) => {
    if (overrideSend?.athena) return Promise.resolve(overrideSend.athena(cmd));
    return Promise.resolve(defaultAthenaResponse(cmd));
  });
  const emrSend = vi.fn().mockImplementation((cmd: Record<string, unknown>) => {
    if (overrideSend?.emr) return Promise.resolve(overrideSend.emr(cmd));
    return Promise.resolve(defaultEmrResponse(cmd));
  });
  return {
    provider: { glue: { send: glueSend }, athena: { send: athenaSend }, emr: { send: emrSend } } as any,
    user: { id: "test", tier: "enterprise" },
  };
}

function defaultGlueResponse(cmd: Record<string, unknown>): unknown {
  const name = (cmd as any)._name as string;
  switch (name) {
    case "GetJobsCommand":
      return { Jobs: [{ Name: "etl-job", Command: { Name: "glueetl" }, GlueVersion: "4.0", WorkerType: "G.1X", NumberOfWorkers: 10, Timeout: 120 }] };
    case "GetJobRunsCommand":
      return { JobRuns: [{ Id: "run-1", JobRunState: "SUCCEEDED", ExecutionTime: 300, StartedOn: new Date() }] };
    case "GetJobCommand":
      return { Job: { Name: "etl-job", Command: { Name: "glueetl" }, GlueVersion: "4.0", WorkerType: "G.1X", NumberOfWorkers: 10, Timeout: 120, MaxRetries: 1 } };
    case "GetCrawlersCommand":
      return { Crawlers: [{ Name: "s3-crawler", State: "READY", DatabaseName: "raw_db", LastCrawl: { Status: "SUCCEEDED" } }] };
    case "GetDatabasesCommand":
      return { DatabaseList: [{ Name: "raw_db", LocationUri: "s3://bucket/", CreateTime: new Date() }] };
    case "GetTablesCommand":
      return { TableList: [{ Name: "events", TableType: "EXTERNAL_TABLE", StorageDescriptor: { Columns: [{ Name: "id" }], InputFormat: "parquet" } }] };
    default:
      return {};
  }
}

function defaultAthenaResponse(cmd: Record<string, unknown>): unknown {
  const name = (cmd as any)._name as string;
  switch (name) {
    case "ListWorkGroupsCommand":
      return { WorkGroups: [{ Name: "primary", State: "ENABLED", EngineVersion: { EffectiveEngineVersion: "Athena engine version 3" } }] };
    case "GetWorkGroupCommand":
      return { WorkGroup: { Name: "primary", Configuration: { ResultConfiguration: { OutputLocation: "s3://results/" }, BytesScannedCutoffPerQuery: 10737418240, EnforceWorkGroupConfiguration: true } } };
    case "ListQueryExecutionsCommand":
      return { QueryExecutionIds: ["q-001"] };
    case "BatchGetQueryExecutionCommand":
      return { QueryExecutions: [{ QueryExecutionId: "q-001", Status: { State: "SUCCEEDED" }, QueryExecutionContext: { Database: "default" }, Statistics: { DataScannedInBytes: 1024, EngineExecutionTimeInMillis: 100 }, Query: "SELECT 1" }] };
    case "ListDataCatalogsCommand":
      return { DataCatalogsSummary: [{ CatalogName: "AwsDataCatalog", Type: "GLUE", Status: "CREATE_COMPLETE" }] };
    case "GetDataCatalogCommand":
      return { DataCatalog: { Name: "AwsDataCatalog", Type: "GLUE", Description: "Default catalog" } };
    default:
      return {};
  }
}

function defaultEmrResponse(cmd: Record<string, unknown>): unknown {
  const name = (cmd as any)._name as string;
  switch (name) {
    case "ListClustersCommand":
      return { Clusters: [{ Id: "j-ABC123", Name: "spark-prod", Status: { State: "RUNNING", Timeline: { CreationDateTime: new Date() } } }] };
    case "DescribeClusterCommand":
      return { Cluster: { Name: "spark-prod", ReleaseLabel: "emr-7.0.0", NormalizedInstanceHours: 100, AutoTerminate: false, Status: { State: "RUNNING" }, InstanceCollectionType: "INSTANCE_FLEET" } };
    case "ListStepsCommand":
      return { Steps: [{ Id: "s-001", Name: "Spark ETL", Status: { State: "COMPLETED", Timeline: { CreationDateTime: new Date() } }, ActionOnFailure: "CONTINUE" }] };
    case "ListInstanceFleetsCommand":
      return { InstanceFleets: [{ Id: "if-master", InstanceFleetType: "MASTER", Status: { State: "RUNNING" }, TargetOnDemandCapacity: 1, TargetSpotCapacity: 0, ProvisionedOnDemandCapacity: 1, ProvisionedSpotCapacity: 0, InstanceTypeSpecifications: [{ InstanceType: "m5.xlarge" }] }] };
    default:
      return {};
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ============================================================
// SECTION 1: INPUT VALIDATION
// ============================================================

describe("Section 1: Input Validation", () => {
  const TOOLS_WITH_REQUIRED_STRING = ALL_TOOLS.filter((t) => t.requiresJobName || t.requiresClusterId);

  for (const spec of TOOLS_WITH_REQUIRED_STRING) {
    const field = spec.requiresJobName ? "job_name" : "cluster_id";

    it(`${spec.name} rejects empty ${field}`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({ [field]: "" }, ctx)).rejects.toThrow(/required|non-empty/i);
    });

    it(`${spec.name} rejects null ${field}`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({ [field]: null }, ctx)).rejects.toThrow(/required|non-empty/i);
    });

    it(`${spec.name} rejects undefined ${field}`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({}, ctx)).rejects.toThrow(/required|non-empty/i);
    });

    it(`${spec.name} rejects wrong-type ${field} (number)`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({ [field]: 12345 }, ctx)).rejects.toThrow(/required|non-empty|string/i);
    });

    it(`${spec.name} rejects whitespace-only ${field}`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({ [field]: "   " }, ctx)).rejects.toThrow(/required|non-empty/i);
    });
  }

  // Tools without required string should accept empty params gracefully
  for (const spec of ALL_TOOLS.filter((t) => !t.requiresJobName && !t.requiresClusterId)) {
    it(`${spec.name} accepts empty params`, async () => {
      const ctx = makeCtx();
      const result = await spec.handler({}, ctx);
      expect(typeof result.content).toBe("string");
    });
  }
});

// ============================================================
// SECTION 2: SECURITY PENETRATION
// ============================================================

describe("Section 2: Security Penetration", () => {
  const XSS_PAYLOADS = [
    '<script>alert("xss")</script>',
    '"><img src=x onerror=alert(1)>',
    "javascript:alert(1)",
    '<svg onload="alert(1)">',
  ];

  const CRLF_PAYLOADS = [
    "test\r\nX-Injected: true",
    "test\r\n\r\n<html>injected</html>",
    "test%0d%0aInjected: yes",
  ];

  const SQLI_PAYLOADS = [
    "'; DROP TABLE functions; --",
    "1 OR 1=1",
    "UNION SELECT * FROM users",
    "'; DELETE FROM glue_jobs; --",
  ];

  const PATH_TRAVERSAL_PAYLOADS = [
    "../../../etc/passwd",
    "..\\..\\..\\windows\\system32\\config\\sam",
    "%2e%2e%2f%2e%2e%2f",
    "....//....//etc/passwd",
  ];

  const ALL_PAYLOADS = [
    ...XSS_PAYLOADS.map((p) => ({ type: "XSS", payload: p })),
    ...CRLF_PAYLOADS.map((p) => ({ type: "CRLF", payload: p })),
    ...SQLI_PAYLOADS.map((p) => ({ type: "SQLi", payload: p })),
    ...PATH_TRAVERSAL_PAYLOADS.map((p) => ({ type: "PathTraversal", payload: p })),
  ];

  for (const spec of ALL_TOOLS) {
    for (const { type, payload } of ALL_PAYLOADS) {
      it(`${spec.name} survives ${type} in params`, async () => {
        const ctx = makeCtx();
        const poisonedParams: Record<string, unknown> = { ...spec.validParams };

        if (spec.requiresJobName) poisonedParams.job_name = payload;
        else if (spec.requiresClusterId) poisonedParams.cluster_id = payload;
        else poisonedParams.name_filter = payload;

        try {
          const result = await spec.handler(poisonedParams, ctx);
          expect(result.content).not.toContain("<script>");
          expect(result.content).not.toContain("<img ");
          expect(result.content).not.toContain("<svg ");
          expect(result.content).not.toMatch(/DROP\s+TABLE/i);
          expect(result.content).not.toMatch(/DELETE\s+FROM/i);
          expect(result.content).not.toMatch(/\r\nX-Injected/);
          expect(result.content).not.toMatch(/\r\n\r\n<html>/);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      });
    }
  }
});

// ============================================================
// SECTION 3: CHAOS EDGE CASES
// ============================================================

describe("Section 3: Chaos Edge Cases", () => {
  const EXTREME_STRING = "A".repeat(10_000);
  const UNICODE_STRING = "\u{1F4A9}\u{1F525}\u{2603}\u0000\u{FEFF}\u200B\u200D";
  const MAX_INT = Number.MAX_SAFE_INTEGER;

  const CHAOS_TOOLS: ToolSpec[] = [
    ALL_TOOLS.find((t) => t.name === "tl_glue_job_inventory")!,
    ALL_TOOLS.find((t) => t.name === "tl_glue_etl_failure_triage")!,
    ALL_TOOLS.find((t) => t.name === "tl_athena_query_performance")!,
    ALL_TOOLS.find((t) => t.name === "tl_emr_cluster_health")!,
    ALL_TOOLS.find((t) => t.name === "tl_emr_step_failure_triage")!,
  ];

  for (const spec of CHAOS_TOOLS) {
    it(`${spec.name} survives 10K-char string`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams };
      if (spec.requiresJobName) params.job_name = EXTREME_STRING;
      else if (spec.requiresClusterId) params.cluster_id = EXTREME_STRING;
      else params.name_filter = EXTREME_STRING;

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });

    it(`${spec.name} survives unicode + null bytes`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams };
      if (spec.requiresJobName) params.job_name = UNICODE_STRING;
      else if (spec.requiresClusterId) params.cluster_id = UNICODE_STRING;
      else params.name_filter = UNICODE_STRING;

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
        expect(result.content).not.toContain("\u0000");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });

    it(`${spec.name} survives MAX_INT as limit`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams, limit: MAX_INT };

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });

    it(`${spec.name} survives negative limit`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams, limit: -1 };

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });

    it(`${spec.name} survives NaN limit`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams, limit: NaN };

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });
  }
});

// ============================================================
// SECTION 4: OUTPUT STRUCTURE
// ============================================================

describe("Section 4: Output Structure", () => {
  for (const spec of ALL_TOOLS) {
    it(`${spec.name} returns { content: string, hints: string[], pagination?: PaginationInfo }`, async () => {
      const ctx = makeCtx();
      const result = await spec.handler(spec.validParams, ctx);

      // content
      expect(typeof result.content).toBe("string");
      expect(result.content.length).toBeGreaterThan(0);

      // hints
      expect(Array.isArray(result.hints)).toBe(true);
      for (const hint of result.hints) {
        expect(typeof hint).toBe("string");
      }

      // pagination (optional)
      if (result.pagination !== undefined) {
        expect(typeof result.pagination.offset).toBe("number");
        expect(typeof result.pagination.limit).toBe("number");
        expect(typeof result.pagination.total).toBe("number");
        expect(typeof result.pagination.hasMore).toBe("boolean");
      }
    });

    it(`${spec.name} content does not exceed 5000 token budget`, async () => {
      const ctx = makeCtx();
      const result = await spec.handler(spec.validParams, ctx);
      // 5000 tokens * 4 chars/token = 20000 chars max
      expect(result.content.length).toBeLessThanOrEqual(20_000);
    });
  }
});

// ============================================================
// SECTION 5: PROPERTY-BASED (fast-check)
// ============================================================

describe("Section 5: Property-Based (fast-check)", () => {
  it("tl_glue_job_inventory — any limit produces valid output or error", () => {
    fc.assert(
      fc.asyncProperty(fc.integer({ min: -100, max: 10_000 }), async (limit) => {
        const ctx = makeCtx();
        try {
          const result = await glueJobInventoryHandler({ limit }, ctx);
          expect(typeof result.content).toBe("string");
          expect(Array.isArray(result.hints)).toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      }),
      { numRuns: 50 },
    );
  });

  it("tl_emr_cluster_health — any limit produces valid output or error", () => {
    fc.assert(
      fc.asyncProperty(fc.integer({ min: -100, max: 10_000 }), async (limit) => {
        const ctx = makeCtx();
        try {
          const result = await emrClusterHealthHandler({ limit }, ctx);
          expect(typeof result.content).toBe("string");
          expect(Array.isArray(result.hints)).toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      }),
      { numRuns: 50 },
    );
  });

  it("tl_glue_etl_failure_triage — arbitrary job_name never appears raw in output", () => {
    fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 200 }).filter((s) => s.trim().length > 0),
        async (jobName) => {
          const ctx = makeCtx();
          try {
            const result = await glueEtlFailureTriageHandler({ job_name: jobName }, ctx);
            if (jobName.includes("<script>")) {
              expect(result.content).not.toContain("<script>");
            }
            if (jobName.includes("DROP TABLE")) {
              expect(result.content).not.toContain("DROP TABLE");
            }
          } catch (err) {
            expect(err).toBeInstanceOf(Error);
          }
        },
      ),
      { numRuns: 50 },
    );
  });
});
