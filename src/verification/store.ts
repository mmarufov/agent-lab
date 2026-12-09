import { createPool } from "@agent-lab/lab/database";

// Workflow steps and route handlers can run in different server modules.
const state = globalThis as typeof globalThis & { verificationPool?: ReturnType<typeof createPool> };
export const verificationPool = () => state.verificationPool ??= createPool();
