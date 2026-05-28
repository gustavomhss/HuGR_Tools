import type { ToolHandler } from "../../server.js";
import type { ElbSecurityPolicyAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import {
  DescribeListenersCommand,
  DescribeSSLPoliciesCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";

export const elbSecurityPolicyAuditHandler: ToolHandler = async (rawParams, ctx) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "load_balancer_arn");
  const params = rawParams as unknown as ElbSecurityPolicyAuditParams;

  const listenersResp = await ctx.elb.send(
    new DescribeListenersCommand({ LoadBalancerArn: params.load_balancer_arn }),
  );
  const httpsListeners = (listenersResp.Listeners ?? []).filter(l => l.Protocol === "HTTPS");

  const policyNames = [...new Set(httpsListeners.map(l => l.SslPolicy).filter(Boolean))] as string[];
  const policiesResp = policyNames.length > 0
    ? await ctx.elb.send(new DescribeSSLPoliciesCommand({ Names: policyNames }))
    : null;
  const policies = policiesResp?.SslPolicies ?? [];

  const sections: string[] = [];
  sections.push(`## TLS Security Policy Audit (${httpsListeners.length} HTTPS listeners)`);

  for (const listener of httpsListeners) {
    const port = listener.Port ?? 0;
    const policy = sanitizeForOutput(listener.SslPolicy ?? "none");
    sections.push(`\nListener :${port} — Policy: ${policy}`);

    const policyDef = policies.find(p2 => p2.Name === listener.SslPolicy);
    if (policyDef) {
      const protocols = (policyDef.SslProtocols ?? []).join(", ");
      sections.push(`  Protocols: ${protocols}`);
      const ciphers = (policyDef.Ciphers ?? []).slice(0, 5).map(c => c.Name).join(", ");
      sections.push(`  Ciphers: ${ciphers}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_ssl_certificate_expiry for certificate monitoring"], pagination };
};
