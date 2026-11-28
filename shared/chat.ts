import { z } from "zod";

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1),
});

export type ChatMessage = z.infer<typeof messageSchema>;

const taskSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  done: z.boolean(),
  dueDate: z.string().optional(),
});

export const createTaskConfirmationSchema = z.object({
  id: z.string(),
  proposedTitle: z.string(),
  proposedDueDate: z.string().optional(),
  similarTasks: z.array(taskSummarySchema).min(1),
  reason: z.string(),
});

export type CreateTaskConfirmation = z.infer<typeof createTaskConfirmationSchema>;

export const chatResponseSchema = z.object({
  reply: z.string(),
  confirmation: createTaskConfirmationSchema.optional(),
});

export type ChatResponse = z.infer<typeof chatResponseSchema>;

export type ConfirmationState = "available" | "pending" | "confirmed" | "cancelled";

export type DisplayMessage = ChatMessage & {
  confirmation?: CreateTaskConfirmation;
  confirmationState?: ConfirmationState;
};

export const confirmationDecisionSchema = z.strictObject({
  action: z.enum(["confirm", "cancel"]),
});

export type ConfirmationDecision = z.infer<typeof confirmationDecisionSchema>["action"];

export const chatRequestSchema = z.object({
  messages: z
    .array(messageSchema)
    .min(1)
    .refine((messages) => messages.at(-1)?.role === "user"),
});
