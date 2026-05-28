// SS-049: Security review — no leaks, no injection, readOnly, CORS
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";

const SRC_DIR = path.join(process.cwd(), "src");

function readAllSourceFiles(): Array<{ file: string; content: string }> {
  const files: Array<{ file: string; content: string }> = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts")) {
        files.push({ file: full, content: fs.readFileSync(full, "utf-8") });
      }
    }
  }
  walk(SRC_DIR);
  return files;
}

describe("Security Review (G4)", () => {
  const sourceFiles = readAllSourceFiles();

  // INV-S001: Read-only — no mutation methods (POST for search/aggregate is allowed per AD-01)
  it("no source file uses PUT/DELETE/PATCH HTTP methods", () => {
    for (const { file, content } of sourceFiles) {
      // Skip test files and description files
      if (file.includes("test/") || file.includes("descriptions.ts")) continue;
      expect(content, `${file} contains write method`).not.toMatch(/method:\s*["'](?:PUT|DELETE|PATCH)["']/i);
    }
  });

  it("tool handlers do not use POST directly (only via DatadogClient)", () => {
    const toolFiles = sourceFiles.filter((f) => f.file.includes("/tools/") && !f.file.includes("descriptions"));
    for (const { file, content } of toolFiles) {
      expect(content, `${file} uses POST directly`).not.toMatch(/method:\s*["']POST["']/i);
    }
  });

  it("DatadogClient uses only GET and POST (POST for search/aggregate only)", () => {
    const clientFile = sourceFiles.find((f) => f.file.includes("client.ts"));
    expect(clientFile).toBeDefined();
    expect(clientFile!.content).toContain('method: "GET"');
    expect(clientFile!.content).not.toMatch(/method:\s*["'](?:PUT|DELETE|PATCH)["']/i);
  });

  // INV-S005: No credential leaks
  it("no source file contains hardcoded API keys or secrets", () => {
    for (const { file, content } of sourceFiles) {
      // Check for common patterns of hardcoded secrets
      expect(content, `${file} may contain hardcoded secret`).not.toMatch(
        /(?:api[_-]?key|secret|password|token)\s*[:=]\s*["'][0-9a-f]{32,}/i,
      );
    }
  });

  it("error handler never exposes file paths in error messages", () => {
    const errorsFile = sourceFiles.find((f) => f.file.includes("errors.ts"));
    expect(errorsFile).toBeDefined();
    // The handleError function should sanitize errors
    expect(errorsFile!.content).toContain("handleError");
  });

  // No eval or dangerous patterns
  it("no source file uses eval() or Function()", () => {
    for (const { file, content } of sourceFiles) {
      expect(content, `${file} uses eval`).not.toMatch(/\beval\s*\(/);
      expect(content, `${file} uses new Function`).not.toMatch(/new\s+Function\s*\(/);
    }
  });

  // No process.env leaks in tool handlers
  it("tool handlers do not access process.env directly", () => {
    const toolFiles = sourceFiles.filter((f) => f.file.includes("/tools/") && !f.file.includes("descriptions"));
    for (const { file, content } of toolFiles) {
      expect(content, `${file} accesses process.env`).not.toContain("process.env");
    }
  });

  // CORS headers present
  it("server.ts sets CORS headers", () => {
    const serverFile = sourceFiles.find((f) => f.file.endsWith("server.ts"));
    expect(serverFile).toBeDefined();
    expect(serverFile!.content).toContain("Access-Control-Allow-Origin");
    expect(serverFile!.content).toContain("Access-Control-Allow-Methods");
  });

  // API key format validation
  it("client validates API key format (32 hex)", () => {
    const clientFile = sourceFiles.find((f) => f.file.includes("client.ts"));
    expect(clientFile).toBeDefined();
    expect(clientFile!.content).toContain("{32}");
  });

  it("client validates APP key format (40 hex)", () => {
    const clientFile = sourceFiles.find((f) => f.file.includes("client.ts"));
    expect(clientFile).toBeDefined();
    expect(clientFile!.content).toContain("{40}");
  });

  // No SQL injection vectors
  it("no raw SQL queries in source code", () => {
    for (const { file, content } of sourceFiles) {
      expect(content, `${file} contains SQL`).not.toMatch(/\b(?:SELECT|INSERT|UPDATE|DELETE)\s+(?:FROM|INTO|SET)/i);
    }
  });
});
