import { z } from "zod";

export const ContainerImageScanInput = z.object({
  repository_name: z.string().max(256).describe("ECR repository name"),
  image_tag: z.string().max(1024).optional().describe("Image tag (default: latest)"),
});

export type ContainerImageScanParams = z.infer<typeof ContainerImageScanInput>;
