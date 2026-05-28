import { z } from "zod";
export const EncryptionKeyAuditInput = z.object({});
export type EncryptionKeyAuditParams = z.infer<typeof EncryptionKeyAuditInput>;
