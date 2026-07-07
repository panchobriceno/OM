/** Shared response-formatting helpers for the OM Ops MCP server. */
import { CHARACTER_LIMIT } from "./constants.js";
import type { Row } from "./db.js";

export enum ResponseFormat {
  MARKDOWN = "markdown",
  JSON = "json",
}

/** A successful tool result carrying both text and structured content. */
export function ok(text: string, structured: unknown) {
  return {
    content: [{ type: "text" as const, text }],
    structuredContent: structured as Record<string, unknown>,
  };
}

/** An error tool result with an actionable message. */
export function fail(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

/** Format a currency amount for human-readable output. */
export function money(amount: number | null | undefined, currency: string | null | undefined): string {
  if (amount === null || amount === undefined) return "—";
  const cur = currency ?? "CLP";
  if (cur === "CLP") return `$${Math.round(amount).toLocaleString("es-CL")} CLP`;
  if (cur === "UF") return `${amount.toLocaleString("es-CL")} UF`;
  return `${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
}

/** Render a list of "key: value" detail lines, skipping null/empty values. */
export function detailLines(pairs: Array<[string, string | number | null | undefined]>): string[] {
  return pairs
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `- **${k}**: ${v}`);
}

/**
 * Wrap a page of rows in a standard pagination envelope for structured output.
 */
export function paginate<T>(
  items: T[],
  total: number,
  offset: number
): {
  total: number;
  count: number;
  offset: number;
  items: T[];
  has_more: boolean;
  next_offset?: number;
} {
  const hasMore = total > offset + items.length;
  return {
    total,
    count: items.length,
    offset,
    items,
    has_more: hasMore,
    ...(hasMore ? { next_offset: offset + items.length } : {}),
  };
}

/**
 * Finalize a tool response: choose markdown or JSON text, and truncate the
 * `items` array if the rendered text would exceed CHARACTER_LIMIT.
 */
export function respond(
  format: ResponseFormat,
  markdown: string,
  structured: Record<string, unknown> & { items?: unknown[] }
) {
  if (format === ResponseFormat.JSON) {
    let text = JSON.stringify(structured, null, 2);
    if (text.length > CHARACTER_LIMIT && Array.isArray(structured.items)) {
      const items = structured.items;
      const keep = Math.max(1, Math.floor(items.length / 2));
      const truncated = {
        ...structured,
        items: items.slice(0, keep),
        truncated: true,
        truncation_message: `Response truncated from ${items.length} to ${keep} items. Use 'offset' or add filters to see more.`,
      };
      text = JSON.stringify(truncated, null, 2);
    }
    return ok(text, structured);
  }
  let text = markdown;
  if (text.length > CHARACTER_LIMIT) {
    text =
      text.slice(0, CHARACTER_LIMIT) +
      "\n\n… (truncated — use 'offset' or add filters, or request response_format='json').";
  }
  return ok(text, structured);
}

/** Convert a DB row into a plain object with numbers/strings preserved. */
export function rowToObject(row: Row): Record<string, string | number | null> {
  return { ...row };
}
