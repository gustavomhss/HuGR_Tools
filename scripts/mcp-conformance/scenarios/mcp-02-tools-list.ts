/**
 * MCP-02: tools/list response shape
 *
 * Validates every tool's `inputSchema` against the JSON-Schema draft-07
 * meta-schema using ajv. Per-tool sanity checks: name, description present,
 * inputSchema valid, no extra top-level fields beyond the MCP Tool spec.
 */

import Ajv from "ajv";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { Scenario, ScenarioResult } from "../runner.js";

// Locate the bundled draft-07 meta-schema shipped with ajv. We read it as JSON
// at runtime (rather than via `import ... assert { type: 'json' }`) to keep the
// scenario portable across node loaders and tsx versions.
async function loadDraft07(): Promise<object> {
  // Find via the ajv package: walk up from this scenario to the workspace root,
  // then look in node_modules/ajv/lib/refs/json-schema-draft-07.json.
  const here = dirname(fileURLToPath(import.meta.url));
  const directCandidates = [
    resolve(here, "../../../node_modules/ajv/lib/refs/json-schema-draft-07.json"),
    resolve(process.cwd(), "node_modules/ajv/lib/refs/json-schema-draft-07.json"),
  ];
  for (const p of directCandidates) {
    try {
      return JSON.parse(await readFile(p, "utf8")) as object;
    } catch {
      // try next
    }
  }
  // pnpm hoist: locate under node_modules/.pnpm/ajv@*/node_modules/ajv/...
  try {
    const { readdir } = await import("node:fs/promises");
    const pnpmRoot = resolve(process.cwd(), "node_modules/.pnpm");
    const entries = await readdir(pnpmRoot);
    const ajvDir = entries.find((d) => d.startsWith("ajv@"));
    if (ajvDir) {
      const p = resolve(pnpmRoot, ajvDir, "node_modules/ajv/lib/refs/json-schema-draft-07.json");
      return JSON.parse(await readFile(p, "utf8")) as object;
    }
  } catch {
    // fall through
  }
  throw new Error("Could not locate ajv draft-07 meta-schema");
}

export const scenario: Scenario = {
  id: "MCP-02",
  title: "tools/list response shape",
  async run({ host, post }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];

    const res = await post(host.url, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });

    checks.push({ name: "HTTP 200", pass: res.status === 200 });
    checks.push({ name: "result.tools is array", pass: Array.isArray(res.body?.result?.tools) });

    const tools: any[] = res.body?.result?.tools ?? [];
    checks.push({ name: "tools array non-empty", pass: tools.length > 0, detail: `n=${tools.length}` });

    // Build ajv that validates schemas against draft-07 meta-schema.
    // Strict false to allow Zod-generated quirks (e.g. minimum on integer).
    // Ajv 8 ships draft-07 already loaded, so addMetaSchema / compile on the
    // meta-schema directly would collide on $id. Use the built-in keyword
    // "$ref": "http://json-schema.org/draft-07/schema#" via getSchema()
    // instead, after loading the meta-schema only if necessary.
    const draft07 = (await loadDraft07()) as { $id?: string; id?: string };
    const ajv = new Ajv({ strict: false, allErrors: true });
    let metaValidate = ajv.getSchema(
      draft07.$id ?? draft07.id ?? "http://json-schema.org/draft-07/schema#",
    );
    if (!metaValidate) {
      // Not pre-loaded — register it ourselves.
      ajv.addMetaSchema(draft07 as any);
      metaValidate = ajv.getSchema(
        draft07.$id ?? draft07.id ?? "http://json-schema.org/draft-07/schema#",
      );
    }
    if (!metaValidate) throw new Error("could not obtain draft-07 validator from ajv");

    // MCP Tool spec allowed top-level fields (2024-11-05):
    //   name, description, inputSchema, annotations (optional, draft)
    const allowedToolFields = new Set([
      "name",
      "description",
      "inputSchema",
      "annotations",
      "outputSchema",
      "title",
      "_meta",
    ]);

    let allNames = true;
    let allDescs = true;
    let allSchemasValid = true;
    let allNoExtras = true;
    const schemaErrors: string[] = [];
    const extraFields: string[] = [];

    for (const t of tools) {
      if (typeof t?.name !== "string" || t.name.length === 0) allNames = false;
      if (typeof t?.description !== "string" || t.description.length === 0) allDescs = false;

      const ok = metaValidate(t?.inputSchema ?? {});
      if (!ok) {
        allSchemasValid = false;
        schemaErrors.push(
          `${t?.name}: ${JSON.stringify(metaValidate.errors?.slice(0, 2))}`,
        );
      }
      // No type:object root?
      if (t?.inputSchema && t.inputSchema.type !== "object") {
        findings.push(`tool '${t.name}' inputSchema.type=${t.inputSchema.type} (spec says object)`);
      }

      const extras = Object.keys(t ?? {}).filter((k) => !allowedToolFields.has(k));
      if (extras.length > 0) {
        allNoExtras = false;
        extraFields.push(`${t?.name}: ${extras.join(",")}`);
      }
    }

    checks.push({ name: "every tool has non-empty name", pass: allNames });
    checks.push({ name: "every tool has non-empty description", pass: allDescs });
    checks.push({
      name: "every inputSchema validates against draft-07",
      pass: allSchemasValid,
      detail: schemaErrors.length ? schemaErrors.slice(0, 2).join(" | ") : "ok",
    });
    checks.push({
      name: "no extra top-level fields on any tool",
      pass: allNoExtras,
      detail: extraFields.length ? extraFields.join(" | ") : "none",
    });

    // Spot-check: search for "required" containing default-valued fields — common
    // Zod→JSONSchema gotcha (default values flagged as required, which is semantically
    // wrong even though it is still draft-07 valid).
    for (const t of tools) {
      const req: string[] = t?.inputSchema?.required ?? [];
      const props = t?.inputSchema?.properties ?? {};
      const defaultsInRequired = req.filter((k) => props[k] && "default" in props[k]);
      if (defaultsInRequired.length > 0) {
        findings.push(
          `tool '${t.name}' marks defaulted fields as required: ${defaultsInRequired.join(", ")} — clients will require args that have server-side defaults`,
        );
      }
    }

    const pass = checks.every((c) => c.pass);
    return {
      pass,
      checks,
      findings,
      raw: { sampleTool: tools[0] ?? null, toolCount: tools.length },
    };
  },
};
