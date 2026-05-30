import { z } from "zod";

export const VpnConnectionHealthInput = z.object({
  vpn_connection_id: z.string().max(1024).optional().describe("Specific VPN connection ID to inspect (optional, lists all if omitted)"),
});

export type VpnConnectionHealthParams = z.infer<typeof VpnConnectionHealthInput>;
