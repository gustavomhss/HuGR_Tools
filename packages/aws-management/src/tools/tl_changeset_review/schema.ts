import { z } from "zod";

export const ChangesetReviewInput = z.object({
  stack_name: z.string().max(256).describe("CloudFormation stack name or ID to review changesets for"),
  changeset_name: z.string().max(256).optional().describe("Specific changeset name to inspect (if omitted, lists all changesets)"),
});

export type ChangesetReviewParams = z.infer<typeof ChangesetReviewInput>;
