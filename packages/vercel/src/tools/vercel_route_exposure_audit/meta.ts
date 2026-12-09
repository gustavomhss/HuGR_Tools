import { z } from "zod";
import { hugrEnvelopeSchema } from "@hugr-datadog/shared/protocol";

export const VERDICTS = ["EXPOSED", "AT_RISK", "PROTECTED", "INSUFFICIENT_DATA"] as const;

export const inputSchema = z
  .object({
    project_id: z.string().min(1).max(256),
    deployment_id: z.string().max(256).optional().describe("Defaults to the latest READY production deployment"),
    max_files: z.number().int().min(10).max(20_000).default(5000),
    probe: z
      .object({
        enabled: z.boolean().default(false).describe("Opt-in: send unauthenticated HEAD requests to sensitive static routes on the deployment's own URL only"),
        max_requests: z.number().int().min(1).max(50).default(15),
        delay_ms: z.number().int().min(100).max(5000).default(300),
      })
      .strict()
      .default({ enabled: false, max_requests: 15, delay_ms: 300 }),
  })
  .strict();

export type Input = z.infer<typeof inputSchema>;

const FindingsSchema = z.object({
  routes_total: z.number(),
  routes_public: z.number(),
  routes_sensitive: z.number(),
  protection: z.object({
    vercel_auth: z.boolean(),
    password: z.boolean(),
    trusted_ips: z.boolean(),
  }),
  sensitive_routes: z.array(z.object({
    path: z.string(),
    reason: z.string(),
    exposed: z.boolean(),
  })),
});

export const meta = {
  name: "vercel_route_exposure_audit" as const,
  description:
    "Enumerates a Vercel deployment's routes (files tree, functions, routes table), joins them with project Deployment Protection (Vercel Authentication, password, trusted IPs) and middleware, flags sensitive routes (admin, internal API, debug, .env, GraphQL, public previews) and reports 'N public routes that should be private'. Optional opt-in rate-limited unauthenticated HEAD probe confirms exposure.",
  inputSchema,
  outputSchema: hugrEnvelopeSchema(FindingsSchema),
  protocol: {
    version: "hugr/1",
    fields: ["decision", "onset", "join", "memory", "impact", "next_actions", "degraded", "skill"],
    joinKeys: ["deployment_id", "route.path"],
  },
};