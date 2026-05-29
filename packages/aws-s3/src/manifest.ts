import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "./adapter/client.js";

import { tool as t_bucket_acl } from "./tools/tl_bucket_acl/index.js";
import { tool as t_bucket_cors } from "./tools/tl_bucket_cors/index.js";
import { tool as t_bucket_encryption } from "./tools/tl_bucket_encryption/index.js";
import { tool as t_bucket_lifecycle } from "./tools/tl_bucket_lifecycle/index.js";
import { tool as t_bucket_location } from "./tools/tl_bucket_location/index.js";
import { tool as t_bucket_logging } from "./tools/tl_bucket_logging/index.js";
import { tool as t_bucket_notification } from "./tools/tl_bucket_notification/index.js";
import { tool as t_bucket_policy } from "./tools/tl_bucket_policy/index.js";
import { tool as t_bucket_replication } from "./tools/tl_bucket_replication/index.js";
import { tool as t_bucket_security_audit } from "./tools/tl_bucket_security_audit/index.js";
import { tool as t_bucket_tagging } from "./tools/tl_bucket_tagging/index.js";
import { tool as t_bucket_versioning } from "./tools/tl_bucket_versioning/index.js";
import { tool as t_bucket_website } from "./tools/tl_bucket_website/index.js";
import { tool as t_list_buckets } from "./tools/tl_list_buckets/index.js";
import { tool as t_list_objects } from "./tools/tl_list_objects/index.js";
import { tool as t_public_access_block } from "./tools/tl_public_access_block/index.js";

export const tools: ToolModule<unknown, S3Provider>[] = [
  t_bucket_acl,
  t_bucket_cors,
  t_bucket_encryption,
  t_bucket_lifecycle,
  t_bucket_location,
  t_bucket_logging,
  t_bucket_notification,
  t_bucket_policy,
  t_bucket_replication,
  t_bucket_security_audit,
  t_bucket_tagging,
  t_bucket_versioning,
  t_bucket_website,
  t_list_buckets,
  t_list_objects,
  t_public_access_block,
];

export const toolByName: Record<string, ToolModule<unknown, S3Provider>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
