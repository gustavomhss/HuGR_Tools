# security-bench

Adversarial penetration tests against the HuGR kernel + bridge.

## Usage

```sh
pnpm bench:sec
```

Boots `security-host.ts` (two kernel server instances — one with wildcard CORS,
one with an explicit allow-list), runs all 10 scenarios sequentially, prints
per-probe results, and writes `docs/architecture/SECURITY_BENCHMARKS.md`.

Exit code 0 on full pass, 2 when any scenario contains a `LEAKED` probe.

## Scenarios

| ID    | Title                                  |
|-------|----------------------------------------|
| SEC-01 | Bearer token leak hunt                |
| SEC-02 | Scope confusion                       |
| SEC-03 | Schema bypass / prototype pollution   |
| SEC-04 | JSON-RPC envelope poisoning           |
| SEC-05 | ReDoS in schemas                      |
| SEC-06 | CORS allow-list bypass                |
| SEC-07 | Bridge MITM scenarios                 |
| SEC-08 | Header injection / response splitting |
| SEC-09 | Premium gating bypass                 |
| SEC-10 | Rate-limit evasion via key normalization |

## Adding a scenario

1. Create `scenarios/secNN-<name>.ts` exporting an async `run(host)` that
   returns `ScenarioFinding`.
2. Register it in `runner.ts`'s `SCENARIOS` array.
3. Update this README and the report markdown header in `runner.ts`.

## Verdict semantics

- **BLOCKED**: attack rejected with the appropriate error (3xx/4xx status,
  no leak in body/headers, no observable side-effect).
- **LEAKED**: attack succeeded — kernel returned the intended success status,
  or the response body/header surface contains attacker-controlled content
  unsafely.
- **INCONCLUSIVE**: ambiguous — observation recorded in evidence, no clear
  "kernel did the wrong thing" signal but worth a human read.
