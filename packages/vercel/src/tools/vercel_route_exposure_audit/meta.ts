import { z } from "zod";
import { protocolOutputSchema, type ToolMeta } from "../../shared/tool.js";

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

export const meta: ToolMeta = {
  name: "vercel_route_exposure_audit",
  description:
    "Enumerates a Vercel deployment's routes (files tree, functions, routes table), joins them with project Deployment Protection (Vercel Authentication, password, trusted IPs) and middleware, flags sensitive routes (admin, internal API, debug, .env, GraphQL, public previews) and reports 'N public routes that should be private'. Optional opt-in rate-limited unauthenticated HEAD probe confirms exposure.",
  protocol_tags: ["decision", "onset", "join", "memory", "impact", "next_actions", "degraded", "skill"],
  inputSchema,
  outputSchema: protocolOutputSchema([...VERDICTS]),
};