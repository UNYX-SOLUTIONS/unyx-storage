import type { ZodType, ZodTypeDef } from "zod";
import { AppError } from "./app-error.js";

export interface ValidationIssue {
  path: string;
  message: string;
}

export function parseInput<Output, Input = unknown>(
  schema: ZodType<Output, ZodTypeDef, Input>,
  input: unknown,
  message = "Invalid request data.",
): Output {
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    const details: ValidationIssue[] = parsed.error.issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.join(".") : "(root)",
      message: issue.message,
    }));
    throw new AppError(400, "VALIDATION_ERROR", message, details);
  }

  return parsed.data;
}
