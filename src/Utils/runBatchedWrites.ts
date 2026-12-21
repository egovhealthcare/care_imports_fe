// Relative, alias-free imports only: tests load this file directly in Node.
import { formatHttpError } from "./request/errorHandler";

export interface WriteRequest {
  url: string;
  method: string;
  body: Record<string, unknown>;
}

export type WriteResult =
  | { ok: true; data: unknown }
  | { ok: false; reason: string };

export interface BatchResponse {
  status: number;
  results?: { status_code: number; data?: unknown }[];
}

export type SendBatch = (requests: WriteRequest[]) => Promise<BatchResponse>;

/** care's MAX_REQUESTS_PER_BATCH_REQUEST default. */
export const BATCH_LIMIT = 20;

const failureReason = (status: number, data: unknown) =>
  data && typeof data === "object"
    ? formatHttpError(data)
    : `Request failed (${status})`;

/**
 * care runs a batch in one transaction, so one bad request rolls back the
 * rest: drop the requests that failed and resend the others until a call
 * succeeds. If a call fails without saying which request did, the whole
 * chunk fails.
 */
export async function runBatchedWrites(
  requests: WriteRequest[],
  send: SendBatch,
  chunkSize = BATCH_LIMIT,
): Promise<WriteResult[]> {
  const results: WriteResult[] = new Array(requests.length);
  const fail = (indices: number[], reason: string) =>
    indices.forEach((i) => (results[i] = { ok: false, reason }));

  for (let start = 0; start < requests.length; start += chunkSize) {
    let pending = requests
      .slice(start, start + chunkSize)
      .map((_, offset) => start + offset);

    while (pending.length > 0) {
      let response: BatchResponse;
      try {
        response = await send(pending.map((i) => requests[i]));
      } catch (error) {
        fail(pending, error instanceof Error ? error.message : "Network error");
        break;
      }

      const rows = response.results ?? [];
      if (response.status < 300) {
        pending.forEach(
          (i, k) => (results[i] = { ok: true, data: rows[k]?.data }),
        );
        break;
      }

      const failed = pending.filter((_, k) => rows[k]?.status_code > 299);
      if (failed.length === 0) {
        fail(pending, `Request failed (${response.status})`);
        break;
      }
      for (const i of failed) {
        const row = rows[pending.indexOf(i)];
        results[i] = {
          ok: false,
          reason: failureReason(row.status_code, row.data),
        };
      }
      pending = pending.filter((i) => !failed.includes(i));
    }
  }

  return results;
}
