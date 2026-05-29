import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ImageCatalogInput } from "./schema.js";
import { imageCatalogHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: ImageCatalogInput,
  handler: imageCatalogHandler as ToolModule<unknown, EC2Provider>["handler"],
};
