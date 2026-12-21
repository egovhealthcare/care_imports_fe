import { HttpError, request } from "@/apis/request";
import batchApi from "@/types/base/batch/batchApi";
import type { ApiRoute } from "@/Utils/request/types";
import { makeUrl } from "@/Utils/request/utils";
import type {
  BatchResponse,
  SendBatch,
  WriteRequest,
} from "@/Utils/runBatchedWrites";

export type { WriteRequest } from "@/Utils/runBatchedWrites";

export function writeRequest(
  route: ApiRoute<unknown, unknown>,
  pathParams: Record<string, string> | undefined,
  body: object,
): WriteRequest {
  return {
    url: makeUrl(route.path, undefined, pathParams),
    method: route.method ?? "GET", // fetch's default, as callApi gets
    body: body as Record<string, unknown>,
  };
}

/** Sends one /batch_requests/ call; a 4xx still returns its per-request results. */
export const sendBatch: SendBatch = async (requests) => {
  try {
    const data = await request(batchApi.batchRequest, {
      body: {
        requests: requests.map((r, i) => ({ ...r, reference_id: String(i) })),
      },
      silent: true,
    });
    return { status: 200, results: data.results };
  } catch (error) {
    if (error instanceof HttpError) {
      const results = (error.cause as { results?: unknown } | undefined)
        ?.results;
      return {
        status: error.status,
        results: Array.isArray(results)
          ? (results as BatchResponse["results"])
          : undefined,
      };
    }
    throw error;
  }
};
