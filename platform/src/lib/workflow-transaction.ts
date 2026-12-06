import { Prisma } from "@prisma/client";
import { db } from "./db";
import { isRetryableTransactionConflict } from "./transaction-conflict";

/** Default budget: three complete attempts. */
export const WORKFLOW_TRANSACTION_ATTEMPTS = 3;

/**
 * Budget for department work that hands a visit on (laboratory and imaging results,
 * dispensing). These writers share hot rows: the visit being handed over and the
 * facility's hash-chained audit head. When several departments finish work on the
 * same visit at once, PostgreSQL aborts all but one of them (40001). Each loser must
 * run again as a complete new transaction, so the budget has to outlast a realistic
 * burst. https://www.postgresql.org/docs/current/mvcc-serialization-failure-handling.html
 */
export const HANDOFF_TRANSACTION_ATTEMPTS = 8;

const BASE_DELAY_MS = 20;
const MAX_BASE_DELAY_MS = 640;

/** Wait before retry `attempt` (0-based): base doubled per attempt and capped, plus up to one base of jitter. */
export function workflowRetryDelay(attempt: number, random = Math.random()) {
  const base = Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_BASE_DELAY_MS);
  return base + Math.floor(random * (base + 1));
}

export async function workflowTransaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  { attempts = WORKFLOW_TRANSACTION_ATTEMPTS }: { attempts?: number } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await db.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
    catch (error) {
      if (!isRetryableTransactionConflict(error) || attempt >= attempts - 1) throw error;
      // Wait outside the aborted transaction so competing audit writers can finish.
      const delay = workflowRetryDelay(attempt);
      await new Promise<void>(resolve => setTimeout(resolve, delay));
    }
  }
}
