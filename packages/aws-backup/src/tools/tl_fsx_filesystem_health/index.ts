import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FsxFilesystemHealthInput } from "./schema.js";
import { fsxFilesystemHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsBackupProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FsxFilesystemHealthInput,
  handler: fsxFilesystemHealthHandler as ToolModule<unknown, AwsBackupProvider>["handler"],
};
