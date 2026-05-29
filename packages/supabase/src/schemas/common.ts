import { z } from "zod";

/**
 * Supabase project refs are exactly 20 lowercase alphanumeric characters.
 * An empty string, typo, or wrong-length ref will silently 404-chain without
 * this validation.
 */
export const projectRefSchema = z
  .string()
  .min(20)
  .max(20)
  .regex(
    /^[a-z0-9]{20}$/,
    "project_ref must be 20 lowercase alphanumeric characters",
  );
