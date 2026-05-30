import { z } from "zod";

export const DbInstanceHealthInput = z.object({
  db_instance_id: z.string().max(1024).describe("DB instance identifier"),
});

export type DbInstanceHealthParams = z.infer<typeof DbInstanceHealthInput>;
