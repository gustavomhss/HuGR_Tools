import { z } from "zod";

export const SslCertificateExpiryInput = z.object({
  load_balancer_arn: z.string().max(1024).describe("Load balancer ARN"),
});

export type SslCertificateExpiryParams = z.infer<typeof SslCertificateExpiryInput>;
