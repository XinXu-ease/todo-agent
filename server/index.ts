import { join } from "node:path";
import { createAgent } from "./agent.ts";
import { createJsonAgentEventLogger } from "./agent-event-logger.ts";
import { createApp } from "./app.ts";
import { getModelClient, model } from "./model.ts";
import {
  createInMemoryTaskConfirmationStore,
  resolveTaskConfirmation,
} from "./task-confirmations.ts";
import { createJsonTaskStore } from "./task-store.ts";

const tasks = createJsonTaskStore(join("data", "tasks.json"));
const eventLogger = createJsonAgentEventLogger(join("data", "agent-event-log.json"));
const confirmations = createInMemoryTaskConfirmationStore();
const client = getModelClient();
const reply = createAgent({
  complete: (request) => client.chat.completions.create(request),
  model,
  tasks,
  eventLogger,
  confirmations,
});
const app = createApp({
  reply,
  tasks,
  resolveConfirmation: (id, action) =>
    resolveTaskConfirmation({ id, action, confirmations, tasks, eventLogger }),
});
const port = Number(process.env.PORT || 3000);
app.listen(port, "127.0.0.1", () => console.log(`小明智能体已启动：http://127.0.0.1:${port}`));
