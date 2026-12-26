import { z } from "zod";

export const paymentBody = z.object({
  action: z.enum(["succeed", "fail", "succeed_twice", "succeed_late"]),
});

export const webhookBody = z.object({
  event_id: z.string().min(1),
  type: z.enum(["payment.succeeded", "payment.failed"]),
  payment_ref: z.string().min(1),
  amount: z.number().int(),
});
export type WebhookBody = z.infer<typeof webhookBody>;
