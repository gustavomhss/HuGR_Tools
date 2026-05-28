import { z } from "zod";

export const MessageDeliveryHealthInput = z.object({
});

export type MessageDeliveryHealthParams = z.infer<typeof MessageDeliveryHealthInput>;
