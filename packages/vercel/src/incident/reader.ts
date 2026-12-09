// VercelReader — read-only typed view over the repo's VercelClient (kernel BaseHttpClient).
import type { VercelClient } from "../adapter/client.js";
import type { VercelCheck, VercelDeployment, VercelEvent } from "./types.js";

type Params = Record<string, string | number | undefined>;

function toQuery(params: Params, teamId: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...params, teamId })) if (v !== undefined) out[k] = String(v);
  return out;
}

export class VercelReader {
  constructor(
    private readonly client: VercelClient,
    private readonly teamId?: string,
  ) {}

  /** Same reader scoped to another team (no-op when `teamId` is empty or unchanged). */
  withTeam(teamId: string | undefined): VercelReader {
    return teamId && teamId !== this.teamId ? new VercelReader(this.client, teamId) : this;
  }

  private get<T>(path: string, params: Params = {}): Promise<T> {
    return this.client.get<T>(path, toQuery(params, this.teamId));
  }

  async listDeployments(params: { projectId: string; target?: string; state?: string; since?: number; until?: number; limit?: number }): Promise<VercelDeployment[]> {
    const res = await this.get<{ deployments: VercelDeployment[] }>("/v6/deployments", {
      projectId: params.projectId,
      target: params.target,
      state: params.state,
      since: params.since,
      until: params.until,
      limit: params.limit ?? 20,
    });
    return res.deployments ?? [];
  }

  getDeployment(idOrUrl: string): Promise<VercelDeployment> {
    return this.get(`/v13/deployments/${encodeURIComponent(idOrUrl)}`);
  }

  async getBuildEvents(id: string, limit = 2000): Promise<VercelEvent[]> {
    const res = await this.get<VercelEvent[] | { events?: VercelEvent[] }>(`/v3/deployments/${encodeURIComponent(id)}/events`, { builds: 1, direction: "backward", limit });
    return Array.isArray(res) ? res : (res.events ?? []);
  }

  async getChecks(id: string): Promise<VercelCheck[]> {
    const res = await this.get<{ checks?: VercelCheck[] }>(`/v1/deployments/${encodeURIComponent(id)}/checks`);
    return res.checks ?? [];
  }
}
