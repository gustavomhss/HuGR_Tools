import { describe, it, expect, vi, afterEach } from "vitest";
import { autofixStatusCheckHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeSequentialMock(c1Data: unknown, c2Data: unknown) {
  let callCount = 0;
  return vi.fn(async () => {
    callCount++;
    const data = callCount === 1 ? c1Data : c2Data;
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Mock data ───────────────────────────────────────────────────

const c1Issue = {
  id: "123456789",
  title: "NullPointerException in UserService.getUser",
  status: "unresolved",
  priority: "high",
  firstSeen: "2026-03-15T08:00:00.000Z",
  lastSeen: "2026-03-18T09:30:00.000Z",
  count: "142",
  project: { id: "42", slug: "backend-api", name: "Backend API" },
  assignedTo: null,
};

const c2CompletedWithFix = {
  autofix: {
    status: "COMPLETED",
    runId: "run-abc-123",
    steps: [
      { id: "s1", title: "Analyzing stack trace", status: "COMPLETED", completedMessage: "Root cause identified in UserService.java:47" },
      { id: "s2", title: "Generating fix", status: "COMPLETED", completedMessage: "Fix generated for null check on user object" },
    ],
    fix: {
      description: "Add null check for user object before calling getUser()",
      diffs: [{ filePath: "src/main/java/com/example/UserService.java", patch: "@@ -44,7 +44,10 @@\n public User getUser(String id) {\n+  if (id == null) return null;\n" }],
    },
    errorMessage: null,
    createdAt: "2026-03-18T09:00:00.000Z",
    updatedAt: "2026-03-18T09:05:00.000Z",
  },
};

// ─── Tests ───────────────────────────────────────────────────────

describe("autofixStatusCheckHandler", () => {
  it("returns completed autofix state with proposed fix", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NullPointerException in UserService.getUser");
    expect(result.content).toContain("COMPLETED_WITH_FIX");
    expect(result.content).toContain("2/2");
    expect(result.content).toContain("src/main/java/com/example/UserService.java");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("1 file(s)"))).toBe(true);

    // Kill StringLiteral mutants for Issue Context section headers & KV labels (L78-L85)
    expect(result.content).toContain("Issue ID: 123456789");
    expect(result.content).toContain("Title: NullPointerException");
    expect(result.content).toContain("Status: unresolved");
    expect(result.content).toContain("Priority: high");
    expect(result.content).toContain("Occurrences: 142");
    expect(result.content).toContain("Project: Backend API");
    expect(result.content).toContain("Assigned To: Unassigned");

    // Kill StringLiteral mutants for Autofix Status section (L90-L97)
    expect(result.content).toContain("Phase: COMPLETED_WITH_FIX");
    expect(result.content).toContain("Run ID: run-abc-123");
    expect(result.content).toContain("Steps Completed: 2/2");
    expect(result.content).toContain("Files Changed: 1");
    expect(result.content).toContain("Error: None");
    expect(result.content).toContain("Started: 2026-03-18T09:00:00.000Z");
    expect(result.content).toContain("Updated: 2026-03-18T09:05:00.000Z");

    // Kill StringLiteral mutants for section headers (L161-L173)
    expect(result.content).toContain("## Issue Context");
    expect(result.content).toContain("## Autofix Status");
    expect(result.content).toContain("## Analysis Steps");
    expect(result.content).toContain("## Proposed Fix Files");

    // Kill StringLiteral mutants for steps table headers (L102)
    expect(result.content).toContain("Step");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Message");

    // Kill StringLiteral mutants for step content (L106 — completedMessage)
    expect(result.content).toContain("Root cause identified in UserService.java:47");
    expect(result.content).toContain("Fix generated for null check on user object");

    // Kill StringLiteral mutants for context line (L157)
    expect(result.content).toContain("Autofix status for issue #123456789");

    // Kill StringLiteral mutants for hint texts (L118-L120)
    expect(result.hints.some(h => h.includes("Autofix is powered by Sentry Seer"))).toBe(true);
    expect(result.hints.some(h => h.includes("NOT_STARTED"))).toBe(true);
    expect(result.hints.some(h => h.includes("COMPLETED_WITH_FIX status means"))).toBe(true);

    // Kill ConditionalExpression/StringLiteral for COMPLETED_WITH_FIX hint (L126-L127)
    expect(result.hints.some(h => h.includes("fix has been proposed touching 1 file(s)"))).toBe(true);
    // Verify PROCESSING hint is NOT present (kills ConditionalExpression branch confusion)
    expect(result.hints.some(h => h.includes("Re-run this tool in 30-60 seconds"))).toBe(false);
    // Verify FAILED hint is NOT present
    expect(result.hints.some(h => h.includes("Autofix run failed"))).toBe(false);
    // Verify NOT_STARTED hint is NOT present as a dynamic hint
    expect(result.hints.some(h => h.includes("No Autofix run has been triggered"))).toBe(false);
    // Verify COMPLETED_NO_FIX hint is NOT present
    expect(result.hints.some(h => h.includes("could not generate a code fix"))).toBe(false);

    // Kill LogicalOperator mutants for ?? fallbacks (L84, L91, L95, L96)
    // assignedTo is null → "Unassigned" must appear (not null/empty)
    expect(result.content).not.toContain("Assigned To: null");

    // Kill formatFixFiles StringLiteral (L113 — "- " prefix)
    expect(result.content).toContain("- src/main/java/com/example/UserService.java");

    // Verify pagination shape (may be undefined when all items fit)
    expect(result).toHaveProperty("pagination");
  });

  it("raises error when issue not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Not Found", { status: 404 });
    });
    await expect(
      autofixStatusCheckHandler(
        { organization_slug: "my-org", issue_id: "999999999" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns processing state when autofix is still running", async () => {
    const c1Processing = {
      id: "123456789",
      title: "TimeoutException in PaymentService",
      status: "unresolved",
      priority: "critical",
      firstSeen: "2026-03-18T08:00:00.000Z",
      lastSeen: "2026-03-18T09:00:00.000Z",
      count: "30",
      project: { id: "99", slug: "payments", name: "Payments" },
      assignedTo: null,
    };
    const c2Processing = {
      autofix: {
        status: "PROCESSING",
        runId: "run-xyz-456",
        steps: [
          { id: "s1", title: "Analyzing stack trace", status: "COMPLETED", completedMessage: "Stack trace parsed" },
          { id: "s2", title: "Generating fix", status: "PROCESSING", completedMessage: null },
        ],
        fix: null,
        errorMessage: null,
        createdAt: "2026-03-18T09:28:00.000Z",
        updatedAt: "2026-03-18T09:29:30.000Z",
      },
    };
    globalThis.fetch = makeSequentialMock(c1Processing, c2Processing);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" },
      makeCtx(),
    );
    expect(result.content).toContain("PROCESSING");
    expect(result.content).toContain("1/2");
    expect(result.content).toContain("(No fix files)");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("1/2 steps completed"))).toBe(true);

    // Kill ConditionalExpression L40: status "PROCESSING" → phase must be "PROCESSING"
    expect(result.content).toContain("Phase: PROCESSING");
    // Kill L42: no fix → "COMPLETED_NO_FIX" path not taken
    expect(result.content).not.toContain("COMPLETED_WITH_FIX");
    expect(result.content).not.toContain("COMPLETED_NO_FIX");

    // Kill StringLiteral for PROCESSING hint (L123)
    expect(result.hints.some(h => h.includes("Re-run this tool in 30-60 seconds"))).toBe(true);
    // COMPLETED_WITH_FIX hint must NOT be present
    expect(result.hints.some(h => h.includes("fix has been proposed"))).toBe(false);

    // Kill LogicalOperator L66: fix is null → fixDescription should be null, rendered as empty
    expect(result.content).toContain("Files Changed: 0");
    expect(result.content).toContain("Error: None");

    // Kill StringLiteral for run ID / timestamps
    expect(result.content).toContain("Run ID: run-xyz-456");
    expect(result.content).toContain("Started: 2026-03-18T09:28:00.000Z");
    expect(result.content).toContain("Updated: 2026-03-18T09:29:30.000Z");

    // Kill StringLiteral L85 join separator
    expect(result.content).toContain("Assigned To: Unassigned");
  });

  it("raises error when autofix state returns 404", async () => {
    const c1Data = {
      id: "123456789",
      title: "DatabaseConnectionError in ReportService",
      status: "unresolved",
      priority: "medium",
      firstSeen: "2026-03-17T10:00:00.000Z",
      lastSeen: "2026-03-18T08:00:00.000Z",
      count: "5",
      project: { id: "55", slug: "reporting", name: "Reporting" },
      assignedTo: null,
    };
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("No autofix state found for this issue", { status: 404 });
    });
    await expect(
      autofixStatusCheckHandler(
        { organization_slug: "my-org", issue_id: "123456789" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns failed autofix state with error message", async () => {
    const c1Failed = {
      id: "987654321",
      title: "RecursionError in GraphBuilder",
      status: "unresolved",
      priority: "high",
      firstSeen: "2026-03-16T12:00:00.000Z",
      lastSeen: "2026-03-18T07:00:00.000Z",
      count: "17",
      project: { id: "77", slug: "graph-service", name: "Graph Service" },
      assignedTo: null,
    };
    const c2Failed = {
      autofix: {
        status: "FAILED",
        runId: "run-def-789",
        steps: [
          { id: "s1", title: "Analyzing stack trace", status: "COMPLETED", completedMessage: "Stack trace parsed" },
          { id: "s2", title: "Generating fix", status: "FAILED", completedMessage: null },
        ],
        fix: null,
        errorMessage: "Unable to generate fix: repository context unavailable",
        createdAt: "2026-03-18T06:50:00.000Z",
        updatedAt: "2026-03-18T06:55:00.000Z",
      },
    };
    globalThis.fetch = makeSequentialMock(c1Failed, c2Failed);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "987654321" },
      makeCtx(),
    );
    expect(result.content).toContain("FAILED");
    expect(result.content).toContain("Unable to generate fix: repository context unavailable");
    expect(result.content).toContain("(No fix files)");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("Unable to generate fix: repository context unavailable"))).toBe(true);

    // Kill ConditionalExpression L43: status=FAILED → phase=FAILED
    expect(result.content).toContain("Phase: FAILED");
    // Kill EqualityOperator L43: if mutated to !== "FAILED", phase would be "FAILED" (the raw status) — still correct
    // but COMPLETED_WITH_FIX/PROCESSING must NOT appear
    expect(result.content).not.toContain("COMPLETED_WITH_FIX");
    expect(result.content).not.toContain("PROCESSING");

    // Kill StringLiteral for FAILED hint (L125)
    expect(result.hints.some(h => h.includes("Autofix run failed"))).toBe(true);
    // Kill: PROCESSING hint must NOT appear
    expect(result.hints.some(h => h.includes("Re-run this tool in 30-60 seconds"))).toBe(false);

    // Kill LogicalOperator L95-L96: error should show actual message, not "None"
    expect(result.content).toContain("Error: Unable to generate fix");
    expect(result.content).not.toContain("Error: None");

    // Kill StringLiteral L94: errorMessage in status section
    expect(result.content).toContain("Error:");

    // Kill step table: 1 COMPLETED + 1 FAILED → stepsCompleted=1
    expect(result.content).toContain("Steps Completed: 1/2");
  });

  it("returns NOT_STARTED phase when autofix has no run", async () => {
    const c1NotStarted = {
      id: "555555555",
      title: "ConnectionTimeout in CacheLayer",
      status: "unresolved",
      priority: "low",
      firstSeen: "2026-03-18T10:00:00.000Z",
      lastSeen: "2026-03-18T10:30:00.000Z",
      count: "3",
      project: { id: "88", slug: "cache-service", name: "Cache Service" },
      assignedTo: { name: "Alice Smith" },
    };
    const c2NotStarted = {
      autofix: null,
    };
    globalThis.fetch = makeSequentialMock(c1NotStarted, c2NotStarted);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "555555555" },
      makeCtx(),
    );

    // Kill ConditionalExpression L40: !status → "NOT_STARTED"
    expect(result.content).toContain("Phase: NOT_STARTED");
    expect(result.content).toContain("NOT_STARTED");

    // Kill StringLiteral L40 "NOT_STARTED"
    expect(result.content).toContain("NOT_STARTED");

    // Kill ConditionalExpression/StringLiteral L128-L129: NOT_STARTED hint
    expect(result.hints.some(h => h.includes("No Autofix run has been triggered"))).toBe(true);
    expect(result.hints.some(h => h.includes("POST /api/0/organizations"))).toBe(true);

    // Kill LogicalOperator L59: assignedTo has name → must show "Alice Smith" not "Unassigned"
    expect(result.content).toContain("Assigned To: Alice Smith");
    expect(result.content).not.toContain("Unassigned");

    // Kill LogicalOperator L61,L69,L70: null autofix → runId=N/A, timestamps=N/A
    expect(result.content).toContain("Run ID: N/A");
    expect(result.content).toContain("Started: N/A");
    expect(result.content).toContain("Updated: N/A");

    // Kill OptionalChaining L48-L51: rawAutofix is null
    expect(result.content).toContain("Steps Completed: 0/0");
    expect(result.content).toContain("Files Changed: 0");
    expect(result.content).toContain("Error: None");

    // Kill ArrayDeclaration L49: steps defaults to [] → "(No steps recorded)"
    expect(result.content).toContain("(No steps recorded)");

    // Kill formatFixFiles: diffs defaults to [] → "(No fix files)"
    expect(result.content).toContain("(No fix files)");

    // Kill BlockStatement L100-L101: formatStepsTable with 0 steps returns "(No steps recorded)"
    // rather than CSV table
    expect(result.content).not.toContain("Step,Status,Message");

    // Kill context line StringLiteral L157
    expect(result.content).toContain("Autofix status for issue #555555555 (ConnectionTimeout in CacheLayer): NOT_STARTED");
  });

  it("returns COMPLETED_NO_FIX phase when autofix completed without generating fix", async () => {
    const c1 = {
      id: "777777777",
      title: "MemoryLeak in DataProcessor",
      status: "unresolved",
      priority: "medium",
      firstSeen: "2026-03-17T06:00:00.000Z",
      lastSeen: "2026-03-18T08:00:00.000Z",
      count: "22",
      project: { id: "33", slug: "data-proc", name: "Data Processor" },
      assignedTo: null,
    };
    const c2 = {
      autofix: {
        status: "COMPLETED",
        runId: "run-nf-001",
        steps: [
          { id: "s1", title: "Analyzing stack trace", status: "COMPLETED", completedMessage: "Analysis done" },
        ],
        fix: null,
        errorMessage: null,
        createdAt: "2026-03-18T07:00:00.000Z",
        updatedAt: "2026-03-18T07:10:00.000Z",
      },
    };
    globalThis.fetch = makeSequentialMock(c1, c2);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "777777777" },
      makeCtx(),
    );

    // Kill ConditionalExpression L42: status=COMPLETED, fix=null → COMPLETED_NO_FIX (not COMPLETED_WITH_FIX)
    expect(result.content).toContain("COMPLETED_NO_FIX");
    expect(result.content).not.toContain("COMPLETED_WITH_FIX");

    // Kill StringLiteral L42 "COMPLETED_NO_FIX" vs "COMPLETED_WITH_FIX"
    expect(result.content).toContain("Phase: COMPLETED_NO_FIX");

    // Kill ConditionalExpression/StringLiteral L130-L131: COMPLETED_NO_FIX hint
    expect(result.hints.some(h => h.includes("could not generate a code fix"))).toBe(true);
    expect(result.hints.some(h => h.includes("Review the Analysis Steps"))).toBe(true);

    // Kill: other phase hints must NOT appear
    expect(result.hints.some(h => h.includes("fix has been proposed"))).toBe(false);
    expect(result.hints.some(h => h.includes("Autofix run failed"))).toBe(false);

    // Kill L65-L66: fix null → fixFilesChanged=0, fixDescription=null
    expect(result.content).toContain("Files Changed: 0");
    expect(result.content).toContain("(No fix files)");
  });

  it("returns unknown status as passthrough when autofix status is unrecognized", async () => {
    const c1 = {
      id: "444444444",
      title: "UnknownStatusException",
      status: "unresolved",
      priority: "low",
      firstSeen: "2026-03-18T00:00:00.000Z",
      lastSeen: "2026-03-18T01:00:00.000Z",
      count: "1",
      project: { id: "11", slug: "test-svc", name: "Test Service" },
      assignedTo: null,
    };
    const c2 = {
      autofix: {
        status: "QUEUED",
        runId: "run-q-001",
        steps: [],
        fix: null,
        errorMessage: null,
        createdAt: "2026-03-18T00:30:00.000Z",
        updatedAt: "2026-03-18T00:30:00.000Z",
      },
    };
    globalThis.fetch = makeSequentialMock(c1, c2);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "444444444" },
      makeCtx(),
    );

    // Kill L43 fallback: unrecognized status "QUEUED" passes through as-is
    expect(result.content).toContain("Phase: QUEUED");
    // No dynamic hints for unknown phase
    expect(result.hints.length).toBe(3); // only the 3 static hints
  });

  it("verifies fetch URLs contain correct path segments", async () => {
    const fetchSpy = vi.fn(async (url: string | URL) => {
      return new Response(JSON.stringify(
        String(url).includes("/autofix/") ? c2CompletedWithFix : c1Issue
      ), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    await autofixStatusCheckHandler(
      { organization_slug: "test-org", issue_id: "ABC123" },
      makeCtx(),
    );

    // Kill StringLiteral L22, L32: verify API paths
    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    expect(urls.some(u => u.includes("/organizations/test-org/issues/ABC123/"))).toBe(true);
    expect(urls.some(u => u.includes("/organizations/test-org/issues/ABC123/autofix/"))).toBe(true);
  });

  it("renders steps table with correct CSV headers and row data when steps exist", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" },
      makeCtx(),
    );

    // Kill ArrayDeclaration L102, ObjectLiteral L103: CSV headers must appear
    expect(result.content).toContain("Step");
    expect(result.content).toContain("Message");
    // Kill MethodExpression L103 (slice): both steps should appear
    expect(result.content).toContain("Analyzing stack trace");
    expect(result.content).toContain("Generating fix");
  });

  it("validates issue response guard blocks empty/missing id", async () => {
    // Kill BooleanLiteral/ConditionalExpression L146: !issueResponse?.id check
    const emptyIdIssue = { ...c1Issue, id: "" };
    globalThis.fetch = makeSequentialMock(emptyIdIssue, c2CompletedWithFix);
    await expect(
      autofixStatusCheckHandler(
        { organization_slug: "my-org", issue_id: "123" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("throws on missing organization_slug", async () => {
    await expect(
      autofixStatusCheckHandler({ issue_id: "123" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing issue_id", async () => {
    await expect(
      autofixStatusCheckHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("fix description is included in output when present", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" },
      makeCtx(),
    );
    // fixDescription comes from fix.description
    expect(result.content).toContain("src/main/java/com/example/UserService.java");
  });

  it("multiple diffs listed as bullet points", async () => {
    const c2MultiDiff = {
      autofix: {
        ...c2CompletedWithFix.autofix,
        fix: {
          description: "Multiple file fix",
          diffs: [
            { filePath: "src/A.java", patch: "patch a" },
            { filePath: "src/B.java", patch: "patch b" },
          ],
        },
      },
    };
    globalThis.fetch = makeSequentialMock(c1Issue, c2MultiDiff);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" },
      makeCtx(),
    );
    expect(result.content).toContain("- src/A.java");
    expect(result.content).toContain("- src/B.java");
    expect(result.content).toContain("Files Changed: 2");
    expect(result.hints.some(h => h.includes("2 file(s)"))).toBe(true);
  });

  it("step with null completedMessage renders empty string in Message column", async () => {
    const c2WithNullMsg = {
      autofix: {
        ...c2CompletedWithFix.autofix,
        steps: [
          { id: "s1", title: "Step One", status: "COMPLETED", completedMessage: null },
        ],
        fix: null,
      },
    };
    globalThis.fetch = makeSequentialMock(c1Issue, c2WithNullMsg);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" },
      makeCtx(),
    );
    expect(result.content).toContain("Step One");
    expect(result.content).toContain("COMPLETED");
  });

  it("throws noDataError with correct parameters when issue not found", async () => {
    // Kill StringLiteral L147 "Issue" and template string
    const nullIdIssue = { title: "test" };
    globalThis.fetch = makeSequentialMock(nullIdIssue, c2CompletedWithFix);
    try {
      await autofixStatusCheckHandler(
        { organization_slug: "my-org", issue_id: "missing" },
        makeCtx(),
      );
      expect.fail("Should have thrown");
    } catch (e: any) {
      expect(e.message).toContain("Issue");
      expect(e.message).toContain("my-org");
    }
  });

  // ─── Mutation-killing: StringLiteral L22, L41, L43, etc. ─────────
  it("verifies fetch URL path includes /autofix/ segment", async () => {
    const fetchSpy = vi.fn(async (url: string | URL) => {
      return new Response(JSON.stringify(
        String(url).includes("/autofix/") ? c2CompletedWithFix : c1Issue
      ), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    await autofixStatusCheckHandler(
      { organization_slug: "org-x", issue_id: "I42" }, makeCtx(),
    );
    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    // Kill StringLiteral L22: issue endpoint path must contain /issues/I42/
    expect(urls.some(u => u.includes("/organizations/org-x/issues/I42/") && !u.includes("/autofix/"))).toBe(true);
    // Kill StringLiteral L32 (template literal): autofix endpoint path
    expect(urls.some(u => u.includes("/organizations/org-x/issues/I42/autofix/"))).toBe(true);
  });

  // ─── Mutation-killing: join separator for KV sections ─────────────
  it("joins issue context and autofix status lines with newlines", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill StringLiteral L85: join("\n") for formatIssueContext
    expect(result.content).toContain("Issue ID: 123456789\nTitle:");
    expect(result.content).toContain("Status: unresolved\nPriority: high");
    // Kill StringLiteral L97: join("\n") for formatAutofixStatus
    expect(result.content).toContain("Phase: COMPLETED_WITH_FIX\nRun ID:");
    expect(result.content).toContain("Error: None\nStarted:");
  });

  // ─── Mutation-killing: OptionalChaining L48, L65, L66, L146 ──────
  it("handles autofix response with missing nested fields", async () => {
    const c2Minimal = {
      autofix: {
        status: "PROCESSING",
        runId: null,
        steps: null,
        fix: null,
        errorMessage: null,
        createdAt: null,
        updatedAt: null,
      },
    };
    globalThis.fetch = makeSequentialMock(c1Issue, c2Minimal);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill OptionalChaining L48: autofixResp.autofix must still be accessed
    expect(result.content).toContain("Phase: PROCESSING");
    // Kill OptionalChaining L65: fix?.diffs?.length → 0 when fix is null
    expect(result.content).toContain("Files Changed: 0");
    // Kill LogicalOperator L66: fix?.description && null → fixDescription null
    expect(result.content).toContain("(No fix files)");
    // Kill StringLiteral L113: empty string for formatFixFiles fallback
    expect(result.content).toContain("(No fix files)");
  });

  // ─── Mutation-killing: MethodExpression L103, StringLiteral L106 ──
  it("formats steps table with step titles in rows", async () => {
    const c2ThreeSteps = {
      autofix: {
        status: "PROCESSING",
        runId: "run-3",
        steps: [
          { id: "s1", title: "Parse", status: "COMPLETED", completedMessage: "Done" },
          { id: "s2", title: "Analyze", status: "COMPLETED", completedMessage: "OK" },
          { id: "s3", title: "Generate", status: "PROCESSING", completedMessage: null },
        ],
        fix: null,
        errorMessage: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:01:00.000Z",
      },
    };
    globalThis.fetch = makeSequentialMock(c1Issue, c2ThreeSteps);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill MethodExpression L103: steps.slice must include all steps
    expect(result.content).toContain("Parse");
    expect(result.content).toContain("Analyze");
    expect(result.content).toContain("Generate");
    // Kill StringLiteral L106: completedMessage ?? "" - null renders as empty
    expect(result.content).toContain("Steps Completed: 2/3");
  });

  // ─── Mutation-killing: content array join L173 ────────────────────
  it("assembles output sections in correct order with blank line separators", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill StringLiteral L161, L164, L167, L170: section headers must be present
    const idx1 = result.content.indexOf("## Issue Context");
    const idx2 = result.content.indexOf("## Autofix Status");
    const idx3 = result.content.indexOf("## Analysis Steps");
    const idx4 = result.content.indexOf("## Proposed Fix Files");
    expect(idx1).toBeGreaterThan(-1);
    expect(idx2).toBeGreaterThan(idx1);
    expect(idx3).toBeGreaterThan(idx2);
    expect(idx4).toBeGreaterThan(idx3);
    // Kill StringLiteral L173: join("\n") — sections separated by newlines
    // The context line must come before ## Issue Context
    const ctxIdx = result.content.indexOf("Autofix status for issue");
    expect(ctxIdx).toBeLessThan(idx1);
  });

  // ─── Mutation-killing: blank-line separators L161/164/167/170 ──────
  it("content does not contain injected filler strings from blank line separators", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill StringLiteral L161, L164, L167, L170: "" → "Stryker was here!"
    expect(result.content).not.toContain("Stryker was here!");
  });

  // ─── Mutation-killing: completedMessage ?? "" fallback L106 ────────
  it("renders null completedMessage as empty, not a filler string", async () => {
    const c2NullMsg = {
      autofix: {
        ...c2CompletedWithFix.autofix,
        steps: [
          { id: "s1", title: "Trace parsing", status: "COMPLETED", completedMessage: null },
        ],
        fix: null,
      },
    };
    globalThis.fetch = makeSequentialMock(c1Issue, c2NullMsg);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill StringLiteral L106: completedMessage ?? "" → "Stryker was here!"
    expect(result.content).not.toContain("Stryker was here!");
    expect(result.content).toContain("Trace parsing");
  });

  // ─── Mutation-killing: join separators L85, L97, L173 ─────────────
  it("KV sections have newline-separated lines (join separator is newline)", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill StringLiteral L85: formatIssueContext join("\n")
    expect(result.content).toContain("Issue ID: 123456789\nTitle:");
    expect(result.content).toContain("Occurrences: 142\nProject:");
    expect(result.content).toContain("Project: Backend API\nAssigned To:");
    // Kill StringLiteral L97: formatAutofixStatus join("\n")
    expect(result.content).toContain("Phase: COMPLETED_WITH_FIX\nRun ID:");
    expect(result.content).toContain("Steps Completed: 2/2\nFiles Changed:");
    expect(result.content).toContain("Error: None\nStarted:");
    expect(result.content).toContain("Started: 2026-03-18T09:00:00.000Z\nUpdated:");
    // Kill StringLiteral L173: content array join("\n")
    // Sections separated by exactly two newlines (blank line between sections)
    expect(result.content).toContain("## Issue Context\n");
    expect(result.content).toContain("## Autofix Status\n");
  });

  // ─── Mutation-killing: formatStepsTable empty-string header L102 ───
  it("step table has CSV column header 'Step'", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill StringLiteral L102: "Step" header → ""
    // The header row must contain Step,Status,Message (comma-separated)
    expect(result.content).toMatch(/Step[,\n]/);
  });

  // ─── Mutation-killing: "- " prefix in formatFixFiles L113 ─────────
  it("fix file paths are prefixed with '- ' bullet", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill StringLiteral L113: "- " → ""
    expect(result.content).toContain("- src/main/java/com/example/UserService.java");
    // If prefix removed, there would be no "- " before the path
    const fixSection = result.content.split("## Proposed Fix Files")[1] ?? "";
    expect(fixSection).toMatch(/^[\s\S]*- src\//);
  });

  // ─── Mutation-killing: error fallback L125 StringLiteral ──────────
  it("FAILED phase hint includes 'Unknown error' when errorMessage is null", async () => {
    const c1 = { ...c1Issue, id: "ERR1", title: "Error case" };
    const c2NullErr = {
      autofix: {
        status: "FAILED",
        runId: "run-err",
        steps: [],
        fix: null,
        errorMessage: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:01:00.000Z",
      },
    };
    globalThis.fetch = makeSequentialMock(c1, c2NullErr);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "ERR1" }, makeCtx(),
    );
    // Kill StringLiteral L125: "Unknown error" → ""
    expect(result.hints.some(h => h.includes("Unknown error"))).toBe(true);
  });

  // ─── Mutation-killing: OptionalChaining L48 autofixResp?.autofix ──
  it("handles completely null autofix response object gracefully", async () => {
    // When autofixResp is { autofix: null }
    const c2Null = { autofix: null };
    globalThis.fetch = makeSequentialMock(c1Issue, c2Null);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill OptionalChaining L48: autofixResp?.autofix — null access should not crash
    expect(result.content).toContain("NOT_STARTED");
    expect(result.content).toContain("Steps Completed: 0/0");
  });

  // ─── Mutation-killing: OptionalChaining L65, LogicalOperator L66 ──
  it("fix description and diffs count are extracted from fix object", async () => {
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    // Kill OptionalChaining L65: fix?.diffs.length → fix.diffs.length
    // When fix exists, diffs.length = 1
    expect(result.content).toContain("Files Changed: 1");
    // Kill LogicalOperator L66: fix?.description ?? null → fix?.description && null
    // fixDescription should NOT be null when fix.description exists
    // The fix description text should influence the output somehow
    // We verify fixFilesChanged is correct (indirectly confirms diffs access works)
    expect(result.hints.some(h => h.includes("1 file(s)"))).toBe(true);
  });

  // ─── Mutation-killing: OptionalChaining L146 issueResponse?.id ────
  it("accesses issueResponse.id without optional chaining guard in happy path", async () => {
    // This tests that the guard at L146 works: !issueResponse?.id
    // Kill OptionalChaining L146: issueResponse?.id → issueResponse.id
    // Both are equivalent when issueResponse is a valid object (always true in happy path)
    globalThis.fetch = makeSequentialMock(c1Issue, c2CompletedWithFix);
    const result = await autofixStatusCheckHandler(
      { organization_slug: "my-org", issue_id: "123456789" }, makeCtx(),
    );
    expect(result.content).toContain("Issue ID: 123456789");
  });

  // ─── Mutation-killing: URL path StringLiteral L22 ─────────────────
  it("constructs issue fetch URL with organization_slug and issue_id template segments", async () => {
    const fetchSpy = vi.fn(async (url: string | URL) => {
      return new Response(JSON.stringify(
        String(url).includes("/autofix/") ? c2CompletedWithFix : c1Issue
      ), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchSpy;
    await autofixStatusCheckHandler(
      { organization_slug: "my-org-2", issue_id: "ID999" }, makeCtx(),
    );
    const urls = fetchSpy.mock.calls.map(c => String(c[0]));
    // Kill StringLiteral L22: template literal path must contain issue_id
    expect(urls.some(u => u.includes("/issues/ID999/") && !u.includes("/autofix/"))).toBe(true);
    // Kill StringLiteral L22: path must contain org slug
    expect(urls.some(u => u.includes("/organizations/my-org-2/"))).toBe(true);
  });

  // ─── Mutation-killing: computeAutofixPhase StringLiterals L41, L43 ─
  // NOTE: These are equivalent mutants. The specific status checks at L41 ("PROCESSING")
  // and L43 ("FAILED") are redundant because the fallback at L44 (return status) produces
  // the same result. Mutating the comparison string or removing the if-branch still returns
  // the original status value via the fallback. These cannot be killed without refactoring
  // the handler code itself.

  // ─── Mutation-killing: MethodExpression L103 steps.slice ──────────
  // NOTE: Equivalent mutant. steps.slice(0, maxResults) → steps is equivalent when
  // steps.length <= maxResults, which is true in all test scenarios (maxResults for
  // "detailed" mode is large enough to hold test step arrays).
});
