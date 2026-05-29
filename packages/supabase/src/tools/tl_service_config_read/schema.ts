import { z } from "zod";

export const ServiceConfigReadInput = z.object({
  ref: z.string().describe(
    "The project reference identifier (short alphanumeric string) for the Supabase project whose service configurations should be read.",
  ),
}).strict();

export type ServiceConfigReadParams = z.infer<typeof ServiceConfigReadInput>;
