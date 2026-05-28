import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import type { ArtifactDomainAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListDomainsCommand,
  ListRepositoriesCommand,
  DescribeDomainCommand,
} from "@aws-sdk/client-codeartifact";

export const artifactDomainAuditHandler = async (rawParams: ArtifactDomainAuditParams, ctx: ToolContext<AwsCicdExtProvider>): Promise<ToolResult> => {
  const params = rawParams;

  const sections: string[] = [];

  if (params.domain) {
    // Detailed view of a single domain
    const domainResp = await ctx.provider.codeartifact.send(
      new DescribeDomainCommand({ domain: params.domain }),
    );
    const domain = domainResp.domain;
    if (!domain) throw noDataError("CodeArtifact domain", params.domain);

    const name = sanitizeForOutput(domain.name ?? "unknown");
    const status = sanitizeForOutput(domain.status ?? "unknown");
    const owner = sanitizeForOutput(domain.owner ?? "");
    const arn = sanitizeForOutput(domain.arn ?? "");
    const repoCount = domain.repositoryCount ?? 0;
    const assetSize = domain.assetSizeBytes != null ? `${Math.round(Number(domain.assetSizeBytes) / (1024 * 1024))} MB` : "n/a";
    const created = domain.createdTime ? new Date(domain.createdTime).toISOString() : "n/a";
    const encryptionKey = sanitizeForOutput(domain.encryptionKey ?? "AWS managed");

    sections.push(`## CodeArtifact Domain: ${name}`);
    sections.push(`Status: ${status} | Owner: ${owner}`);
    sections.push(`ARN: ${arn}`);
    sections.push(`Repositories: ${repoCount} | Asset Size: ${assetSize}`);
    sections.push(`Created: ${created}`);
    sections.push(`Encryption: ${encryptionKey}`);

    // List repos in this domain
    const repoResp = await ctx.provider.codeartifact.send(
      new ListRepositoriesCommand({}),
    );
    const allRepos = repoResp.repositories ?? [];
    const domainRepos = allRepos.filter(r => r.domainName === params.domain);

    sections.push("");
    sections.push(`Repositories in domain (${domainRepos.length}):`);
    for (const repo of domainRepos) {
      const rName = sanitizeForOutput(repo.name ?? "unknown");
      const rDesc = sanitizeForOutput(repo.description ?? "");
      sections.push(`  - ${rName}${rDesc ? `: ${rDesc}` : ""}`);
    }
  } else {
    // List all domains
    const listResp = await ctx.provider.codeartifact.send(new ListDomainsCommand({}));
    const domains = listResp.domains ?? [];
    if (domains.length === 0) throw noDataError("CodeArtifact domains", "this account/region");

    sections.push(`## CodeArtifact Domain Audit (${domains.length} domains)`);
    sections.push("");

    for (const domain of domains) {
      const name = sanitizeForOutput(domain.name ?? "unknown");
      const status = sanitizeForOutput(domain.status ?? "unknown");
      const owner = sanitizeForOutput(domain.owner ?? "");
      sections.push(`### ${name}`);
      sections.push(`Status: ${status} | Owner: ${owner}`);
      sections.push("");
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  const hints = ["Use tl_artifact_domain_audit with domain parameter for detailed repository listing"];
  return { content: trimmed, hints, pagination };
};
