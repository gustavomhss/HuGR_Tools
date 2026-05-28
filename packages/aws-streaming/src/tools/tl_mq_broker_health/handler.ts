import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import type { MqBrokerHealthParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListBrokersCommand,
  DescribeBrokerCommand,
} from "@aws-sdk/client-mq";

export const mqBrokerHealthHandler = async (
  rawParams: MqBrokerHealthParams,
  ctx: ToolContext<AwsStreamingProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MqBrokerHealthParams;

  if (params.broker_id) {
    // Detailed single broker health
    const resp = await ctx.provider.mq.send(
      new DescribeBrokerCommand({ BrokerId: params.broker_id }),
    ).catch((err: Error) => {
      if (err.name === "NotFoundException") {
        throw noDataError(params.broker_id!, "Amazon MQ brokers");
      }
      throw err;
    });

    const safeName = sanitizeForOutput(resp.BrokerName ?? "unknown");
    const state = sanitizeForOutput(resp.BrokerState ?? "unknown");
    const engine = sanitizeForOutput(resp.EngineType ?? "unknown");
    const version = sanitizeForOutput(resp.EngineVersion ?? "unknown");
    const deployMode = sanitizeForOutput(resp.DeploymentMode ?? "unknown");
    const instanceType = sanitizeForOutput(resp.HostInstanceType ?? "unknown");
    const publicAccess = resp.PubliclyAccessible ?? false;
    const autoUpgrade = resp.AutoMinorVersionUpgrade ?? false;
    const storageType = sanitizeForOutput(resp.StorageType ?? "unknown");
    const pendingVersion = resp.PendingEngineVersion
      ? sanitizeForOutput(resp.PendingEngineVersion)
      : null;

    const sections: string[] = [];
    sections.push(`## Amazon MQ Broker: ${safeName}`);
    sections.push(`State: ${state} | Engine: ${engine} ${version}`);
    sections.push(`Deployment: ${deployMode} | Instance: ${instanceType}`);
    sections.push(`Storage: ${storageType} | Public: ${publicAccess ? "YES" : "no"}`);
    sections.push(`Auto Upgrade: ${autoUpgrade ? "yes" : "NO"}`);
    if (pendingVersion) {
      sections.push(`Pending Engine Version: ${pendingVersion}`);
    }

    // Endpoints
    const instances = resp.BrokerInstances ?? [];
    if (instances.length > 0) {
      sections.push("\n## Endpoints");
      for (const inst of instances) {
        const ip = sanitizeForOutput(inst.IpAddress ?? "unknown");
        sections.push(`  Instance: ${ip}`);
        const endpoints = inst.Endpoints ?? [];
        for (const ep of endpoints) {
          sections.push(`    ${sanitizeForOutput(ep)}`);
        }
      }
    }

    // Users
    const users = resp.Users ?? [];
    if (users.length > 0) {
      sections.push(`\n## Users (${users.length})`);
      for (const u of users) {
        const uName = sanitizeForOutput(u.Username ?? "");
        const pending = u.PendingChange ? ` [${sanitizeForOutput(u.PendingChange)}]` : "";
        sections.push(`  ${uName}${pending}`);
      }
    }

    // Maintenance window
    const mw = resp.MaintenanceWindowStartTime;
    if (mw) {
      sections.push(`\n## Maintenance Window`);
      sections.push(`  ${sanitizeForOutput(mw.DayOfWeek ?? "")} ${mw.TimeOfDay ?? ""} ${sanitizeForOutput(mw.TimeZone ?? "UTC")}`);
    }

    // Configurations
    const currentConfig = resp.Configurations?.Current;
    const pendingConfig = resp.Configurations?.Pending;
    if (currentConfig) {
      sections.push(`\n## Configuration`);
      sections.push(`  Current: revision ${currentConfig.Revision ?? "?"}`);
      if (pendingConfig) {
        sections.push(`  Pending: revision ${pendingConfig.Revision ?? "?"}`);
      }
    }

    // Health assessment
    sections.push("\n## Health Assessment");
    const risks: string[] = [];
    if (state !== "RUNNING") risks.push(`Broker state is ${state} (not RUNNING)`);
    if (publicAccess) risks.push("SECURITY: Broker is publicly accessible");
    if (!autoUpgrade) risks.push("Auto minor version upgrade is disabled");
    if (deployMode === "SINGLE_INSTANCE") risks.push("Single instance deployment (no HA)");

    if (risks.length === 0) {
      sections.push("Health: GOOD");
    } else if (risks.length <= 2) {
      sections.push("Health: WARNING");
      for (const r of risks) sections.push(`  - ${r}`);
    } else {
      sections.push("Health: CRITICAL");
      for (const r of risks) sections.push(`  - ${r}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_mq_queue_depth to check queue depths and message counts",
        ...(publicAccess ? ["SECURITY: Consider disabling public access for production brokers"] : []),
        ...(deployMode === "SINGLE_INSTANCE" ? ["Consider ACTIVE_STANDBY_MULTI_AZ for production HA"] : []),
      ],
      pagination,
    };
  }

  // List all brokers
  const listResp = await ctx.provider.mq.send(new ListBrokersCommand({ MaxResults: 100 }));
  const brokers = listResp.BrokerSummaries ?? [];

  if (brokers.length === 0) {
    throw noDataError("Amazon MQ brokers", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## Amazon MQ Broker Inventory (${brokers.length})`);

  for (const b of brokers) {
    const name = sanitizeForOutput(b.BrokerName ?? "unknown");
    const state = sanitizeForOutput(b.BrokerState ?? "unknown");
    const engine = sanitizeForOutput(b.EngineType ?? "");
    const mode = sanitizeForOutput(b.DeploymentMode ?? "");
    const flag = state === "RUNNING" ? "" : " [!]";
    sections.push(`  ${name}: ${state} | ${engine} | ${mode}${flag}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, brokers.length, brokers.length, 0,
  );

  return {
    content: trimmed,
    hints: ["Use tl_mq_broker_health with broker_id for detailed broker health"],
    pagination,
  };
};
