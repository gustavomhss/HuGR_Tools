import { z } from "zod";

const ForwardingRuleExpectation = z.object({
  source: z.string().max(2048).describe("Source email address to match"),
  destination: z.string().max(1024).describe("Destination email address to forward to"),
});

export const EmailForwardingVerificationInput = z.object({
  zone_id: z.string().max(1024).describe(
    "The Cloudflare Zone ID for the domain where email routing is being verified",
  ),
  expected_forwarding_rules: z
    .array(ForwardingRuleExpectation).max(100)
    .optional()
    .describe(
      'List of expected source-to-destination email address mappings to validate against configured routing rules (e.g., [{"source": "contact@example.com", "destination": "inbox@gmail.com"}])',
    ),
  include_disabled_rules: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Whether to include disabled routing rules in the output alongside enabled ones",
    ),
}).strict();

export type EmailForwardingVerificationParams = z.infer<
  typeof EmailForwardingVerificationInput
>;
