// Tool contract types — the interface every tool module must satisfy.

import type { ZodType } from "zod";
import type { User } from "../ports/identity.js";
import type { Clock } from "../ports/clock.js";

export interface ToolResult {
  content: string;
  hints?: string[];
}

export interface ToolContext<TProvider = unknown> {
  user: User;
  provider: TProvider;
  clock: Clock;
  extras?: Record<string, unknown>;
}

export interface ToolModule<TInput = Record<string, unknown>, TProvider = unknown> {
  name: string;
  description: string;
  schema: ZodType<TInput>;
  tags?: string[];
  premium?: boolean;
  handler: (input: TInput, ctx: ToolContext<TProvider>) => Promise<ToolResult>;
}
