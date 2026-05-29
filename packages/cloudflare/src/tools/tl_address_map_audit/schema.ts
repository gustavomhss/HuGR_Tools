import { z } from "zod";

export const AddressMapAuditInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID scoping the entire address map audit",
  ),
  address_map_ids: z.array(z.string()).nullable().optional().default(null).describe(
    "Specific address map IDs to audit; omit to audit all maps in the account",
  ),
  prefix_filter: z.string().nullable().optional().default(null).describe(
    "CIDR prefix range to restrict the prefix inventory reconciliation (e.g., 192.0.2.0/24); omit to reconcile all prefixes",
  ),
}).strict();

export type AddressMapAuditParams = z.infer<typeof AddressMapAuditInput>;
