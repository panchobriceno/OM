/** Reusable Zod schema fragments for the OM Ops MCP server. */
import { z } from "zod";
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  CLIENT_STATUSES,
  PROJECT_STATUSES,
  SERVICE_TYPES,
  TASK_STATUSES,
  TASK_PRIORITIES,
  CAMPAIGN_PLATFORMS,
  CAMPAIGN_STATUSES,
  INVOICE_STATUSES,
  CURRENCIES,
} from "./constants.js";
import { ResponseFormat } from "./format.js";

export const responseFormat = z
  .nativeEnum(ResponseFormat)
  .default(ResponseFormat.MARKDOWN)
  .describe("Output format: 'markdown' (human-readable, default) or 'json' (machine-readable).");

export const limit = z
  .number()
  .int()
  .min(1)
  .max(MAX_LIMIT)
  .default(DEFAULT_LIMIT)
  .describe(`Maximum results to return (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT}).`);

export const offset = z
  .number()
  .int()
  .min(0)
  .default(0)
  .describe("Number of results to skip for pagination (default 0).");

/** An ISO-ish date string (YYYY-MM-DD). Kept as a string for SQLite. */
export const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format.")
  .describe("Date in YYYY-MM-DD format.");

export const clientStatus = z.enum(CLIENT_STATUSES);
export const projectStatus = z.enum(PROJECT_STATUSES);
export const serviceType = z.enum(SERVICE_TYPES);
export const taskStatus = z.enum(TASK_STATUSES);
export const taskPriority = z.enum(TASK_PRIORITIES);
export const campaignPlatform = z.enum(CAMPAIGN_PLATFORMS);
export const campaignStatus = z.enum(CAMPAIGN_STATUSES);
export const invoiceStatus = z.enum(INVOICE_STATUSES);
export const currency = z.enum(CURRENCIES);

export const idField = (label: string) =>
  z.number().int().positive().describe(`Numeric id of the ${label}.`);
