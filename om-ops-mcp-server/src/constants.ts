/** Shared constants for the OM Ops MCP server. */

/** Maximum characters in a single tool response before truncation kicks in. */
export const CHARACTER_LIMIT = 25000;

/** Default page size for list tools. */
export const DEFAULT_LIMIT = 20;

/** Maximum page size for list tools. */
export const MAX_LIMIT = 100;

export const CLIENT_STATUSES = ["prospect", "active", "paused", "churned"] as const;
export const PROJECT_STATUSES = ["planning", "active", "paused", "completed", "cancelled"] as const;
export const SERVICE_TYPES = [
  "meta_ads",
  "google_ads",
  "seo",
  "social_media",
  "web",
  "branding",
  "email_marketing",
  "other",
] as const;
export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done", "cancelled"] as const;
export const TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const CAMPAIGN_PLATFORMS = ["meta", "google", "tiktok", "linkedin", "email", "other"] as const;
export const CAMPAIGN_STATUSES = ["draft", "active", "paused", "ended"] as const;
export const INVOICE_STATUSES = ["draft", "sent", "paid", "overdue", "void"] as const;
export const CURRENCIES = ["CLP", "UF", "USD"] as const;

/** Task statuses considered "open" (pending work). */
export const OPEN_TASK_STATUSES = ["todo", "in_progress", "blocked"] as const;

/** Invoice statuses considered "unpaid" (money outstanding). */
export const UNPAID_INVOICE_STATUSES = ["sent", "overdue"] as const;
