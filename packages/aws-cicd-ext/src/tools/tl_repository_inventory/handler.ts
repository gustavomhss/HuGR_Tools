import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import type { RepositoryInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListRepositoriesCommand,
  GetRepositoryCommand,
} from "@aws-sdk/client-codecommit";

export const repositoryInventoryHandler = async (rawParams: RepositoryInventoryParams, ctx: ToolContext<AwsCicdExtProvider>): Promise<ToolResult> => {
  const params = rawParams;

  if (params.repository_name) {
    // Fetch single repo
    const repoResp = await ctx.provider.codecommit.send(
      new GetRepositoryCommand({ repositoryName: params.repository_name }),
    );
    const repo = repoResp.repositoryMetadata;
    if (!repo) throw noDataError("repository", params.repository_name);

    const sections: string[] = [];
    sections.push(`## Repository: ${sanitizeForOutput(repo.repositoryName ?? "unknown")}`);
    sections.push(`ARN: ${sanitizeForOutput(repo.Arn ?? "")}`);
    sections.push(`Description: ${sanitizeForOutput(repo.repositoryDescription ?? "none")}`);
    sections.push(`Default Branch: ${sanitizeForOutput(repo.defaultBranch ?? "none")}`);
    sections.push(`Clone URL (HTTPS): ${sanitizeForOutput(repo.cloneUrlHttp ?? "")}`);
    sections.push(`Clone URL (SSH): ${sanitizeForOutput(repo.cloneUrlSsh ?? "")}`);
    sections.push(`Created: ${repo.creationDate ? new Date(repo.creationDate).toISOString() : "n/a"}`);
    sections.push(`Last Modified: ${repo.lastModifiedDate ? new Date(repo.lastModifiedDate).toISOString() : "n/a"}`);

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
    return { content: trimmed, hints: ["Use tl_deployment_health to check deployments from this repository"], pagination };
  }

  // List all repos
  const listResp = await ctx.provider.codecommit.send(new ListRepositoriesCommand({}));
  const repos = listResp.repositories ?? [];
  if (repos.length === 0) throw noDataError("CodeCommit repositories", "this account/region");

  const sections: string[] = [];
  sections.push(`## CodeCommit Repository Inventory (${repos.length} repositories)`);
  sections.push("");

  for (const repo of repos) {
    const name = sanitizeForOutput(repo.repositoryName ?? "unknown");
    const id = sanitizeForOutput(repo.repositoryId ?? "");
    sections.push(`- ${name} (${id})`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, repos.length, repos.length, 0);
  const hints = ["Use tl_repository_inventory with repository_name for detailed info"];
  return { content: trimmed, hints, pagination };
};
