import { z } from "zod";

export const ContainerImageScanInput = z.object({
  repository_name: z.string().describe("ECR repository name"),
  image_tag: z.string().optional().describe("Image tag (default: latest)"),
});

export type ContainerImageScanParams = z.infer<typeof ContainerImageScanInput>;
