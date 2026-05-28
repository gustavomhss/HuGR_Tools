import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { SslCertificateExpiryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { DescribeListenersCommand } from "@aws-sdk/client-elastic-load-balancing-v2";

export const sslCertificateExpiryHandler = async (params: SslCertificateExpiryParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  validateRequiredString(params as Record<string, unknown>, "load_balancer_arn");

  const resp = await ctx.provider.elb.send(
    new DescribeListenersCommand({ LoadBalancerArn: params.load_balancer_arn }),
  );
  const httpsListeners = (resp.Listeners ?? []).filter(l => l.Protocol === "HTTPS");

  const sections: string[] = [];
  sections.push(`## SSL Certificate Expiry (${httpsListeners.length} HTTPS listeners)`);

  for (const listener of httpsListeners) {
    const port = listener.Port ?? 0;
    const certs = listener.Certificates ?? [];
    const policy = sanitizeForOutput(listener.SslPolicy ?? "none");
    sections.push(`\nListener :${port} — Policy: ${policy}`);
    for (const cert of certs) {
      sections.push(`  certificate: ${sanitizeForOutput(cert.CertificateArn ?? "")}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_elb_security_policy_audit for TLS policy details"], pagination };
};
