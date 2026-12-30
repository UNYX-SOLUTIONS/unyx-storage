import type { ApiErrorBody } from "@unyx/shared";

export interface ErrorResponseInput {
  code: string;
  message: string;
  statusCode: number;
  requestId: string;
  details?: unknown;
}

export function buildErrorResponse(input: ErrorResponseInput): ApiErrorBody {
  return {
    success: false,
    error: {
      code: input.code,
      message: input.message,
      ...(input.details === undefined ? {} : { details: input.details }),
      request_id: input.requestId,
    },
  };
}
