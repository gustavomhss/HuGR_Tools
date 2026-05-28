// Pedagogic error handler for AWS EC2
// INVARIANT: never exposes stack trace, internal paths, or AWS credentials (INV-S005)

import type { ToolError } from "../types/index.js";
import { sanitizeForOutput } from "./sanitize.js";

export class ToolExecutionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly hint: string,
    public readonly suggestions?: string[],
  ) {
    super(message);
    this.name = "ToolExecutionError";
  }
}

export function handleError(error: unknown): ToolError {
  if (error instanceof ToolExecutionError) {
    return {
      error: error.code,
      message: error.message,
      hint: error.hint,
      suggestions: error.suggestions,
    };
  }

  if (error instanceof Error) {
    const msg = error.message;
    const name = error.name;

    // AWS SDK specific error patterns
    if (name === "CredentialsProviderError" || msg.includes("Could not load credentials")) {
      return {
        error: "auth_failed",
        message: "AWS credentials not found or invalid.",
        hint: "Configure AWS credentials via environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY), IAM role, or AWS SSO.",
      };
    }

    if (name === "ExpiredTokenException" || msg.includes("expired")) {
      return {
        error: "auth_expired",
        message: "AWS credentials have expired.",
        hint: "Refresh your AWS credentials. If using SSO, run 'aws sso login'. If using STS, request new temporary credentials.",
      };
    }

    if (name === "UnauthorizedOperation" || name === "AccessDeniedException" || msg.includes("AccessDenied") || msg.includes("Forbidden") || msg.includes("UnauthorizedOperation")) {
      return {
        error: "forbidden",
        message: "Access denied by AWS EC2.",
        hint: "Your IAM role/user may lack the required ec2:Describe* permissions. Check the IAM policy attached to your credentials.",
      };
    }

    if (name === "ThrottlingException" || name === "RequestLimitExceeded" || msg.includes("Throttling") || msg.includes("Rate exceeded") || msg.includes("RequestLimitExceeded")) {
      return {
        error: "rate_limited",
        message: "AWS EC2 API rate limit exceeded.",
        hint: "Wait a few seconds and retry. Consider requesting a service quota increase.",
      };
    }

    if (msg.includes("timeout") || msg.includes("Timeout") || name === "TimeoutError") {
      return {
        error: "timeout",
        message: "Request to AWS EC2 timed out.",
        hint: "Try a more specific query with filters to reduce the scope of the request.",
      };
    }

    if (msg.includes("ECONNREFUSED") || msg.includes("fetch failed") || msg.includes("NetworkingError")) {
      return {
        error: "network_error",
        message: "Could not reach AWS EC2.",
        hint: "Check network connectivity and AWS region configuration. Check https://health.aws.amazon.com/",
      };
    }

    if (name === "InvalidParameterValue" || msg.includes("InvalidParameterValue")) {
      return {
        error: "validation_error",
        message: `AWS validation error: ${sanitizeForOutput(msg)}`,
        hint: "Check the request parameters. Instance IDs should be like i-0123456789abcdef0, VPC IDs like vpc-0123456789abcdef0.",
      };
    }

    if (msg.includes("does not exist") || msg.includes("not found") || msg.includes("InvalidInstanceID.NotFound") || msg.includes("InvalidGroup.NotFound")) {
      return {
        error: "not_found",
        message: `The requested AWS resource was not found: ${sanitizeForOutput(msg)}`,
        hint: "Verify the resource identifier and AWS region are correct.",
      };
    }

    // 5xx server errors
    if (name === "InternalError" || name === "ServiceUnavailableException" || /\b5\d{2}\b/.test(msg)) {
      return {
        error: "upstream_error",
        message: "AWS EC2 returned a server error.",
        hint: "This is an AWS-side issue. Check https://health.aws.amazon.com/ and retry later.",
      };
    }
  }

  return {
    error: "internal_error",
    message: "An unexpected error occurred while processing your request.",
    hint: "Please retry. If the issue persists, check your parameters.",
  };
}

export function noDataError(
  resource: string,
  context: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `No data found for '${sanitizeForOutput(resource)}' in ${sanitizeForOutput(context)}.`,
    "Verify the resource exists and you have the correct identifier.",
  );
}

export function validationError(
  field: string,
  message: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "validation_error",
    `Invalid parameter '${sanitizeForOutput(field)}': ${sanitizeForOutput(message)}`,
    "Check the parameter values and try again.",
  );
}

export function validateRequiredString(
  params: Record<string, unknown> | null | undefined,
  field: string,
  label?: string,
): void {
  const value = params?.[field];
  if (value === undefined || value === null || typeof value !== "string" || value.trim() === "") {
    throw validationError(field, `${label ?? field} is required and must be a non-empty string`);
  }
}

export function validateRequiredStringArray(
  params: Record<string, unknown> | null | undefined,
  field: string,
  label?: string,
): void {
  const value = params?.[field];
  if (!Array.isArray(value) || value.length === 0) {
    throw validationError(field, `${label ?? field} is required and must be a non-empty array of strings`);
  }
  for (const item of value) {
    if (typeof item !== "string") {
      throw validationError(field, `All items in ${label ?? field} must be strings`);
    }
  }
}
