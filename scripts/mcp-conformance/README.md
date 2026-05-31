# MCP conformance bench

Validates the @hugr/kernel MCP JSON-RPC implementation against the MCP
2024-11-05 spec using:

- raw HTTP probes (scenarios MCP-01..07, MCP-09, MCP-10)
- the official `@modelcontextprotocol/sdk` Client (scenario MCP-08)

## Run

```sh
pnpm bench:mcp           # boots host, runs all 10 scenarios, exits
# or
tsx scripts/mcp-conformance/runner.ts
```

Env vars:

| var             | default | meaning                                 |
| --------------- | ------- | --------------------------------------- |
| `MCP_PORT`      | 8788    | port the conformance host binds to      |
| `MCP_KEEP_HOST` | unset   | when set, leaves the host running       |

## Layout

```
scripts/mcp-conformance/
  host.ts          # boots a real kernel MCP server (3 tools)
  runner.ts        # loads + runs all 10 scenarios
  scenarios/       # one .ts per spec scenario, MCP-01..MCP-10
  last-run.json    # machine-readable artifact (written every run)
```

## Final report

See [`docs/architecture/MCP_CONFORMANCE.md`](../../docs/architecture/MCP_CONFORMANCE.md).

## Pointing MCP Inspector at the host

```sh
# terminal 1
MCP_KEEP_HOST=1 pnpm bench:mcp          # leaves host on :8788
# look in the output for: "[mcp-host] PRO token: <base64>"

# terminal 2
npx @modelcontextprotocol/inspector
# In the Inspector UI:
#   Transport       = Streamable HTTP
#   URL             = http://127.0.0.1:8788/
#   Headers         = Authorization: Bearer <PRO_TOKEN from terminal 1>
# Click Connect → List Tools → call cf_zone_readiness_check
```
