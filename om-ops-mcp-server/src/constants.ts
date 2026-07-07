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

// --- Meta (Facebook/Instagram) Marketing API ---

/** Graph API version used for Meta calls (override with META_API_VERSION). */
export const META_API_VERSION = process.env.META_API_VERSION ?? "v21.0";

/** Graph API base URL. */
export const META_GRAPH_BASE = "https://graph.facebook.com";

/**
 * Full set of Marketing/Business permissions ("maximum permissions") an OM Ops
 * Meta token should be granted to unlock every tool here. Read-only tools need
 * only the *_read / read_insights scopes; write tools need ads_management and
 * the corresponding manage scopes.
 */
export const META_SCOPES = [
  "ads_read",
  "ads_management",
  "business_management",
  "read_insights",
  "leads_retrieval",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_ads",
  "pages_manage_metadata",
  "instagram_basic",
  "instagram_manage_insights",
  "catalog_management",
] as const;

/** Meta action_types that count as a "lead" when parsing insights. */
export const META_LEAD_ACTION_TYPES = [
  "lead",
  "onsite_conversion.lead_grouped",
  "offsite_conversion.fb_pixel_lead",
  "leadgen_grouped",
] as const;

/** Meta action_types that count as a "purchase/conversion" when parsing insights. */
export const META_CONVERSION_ACTION_TYPES = [
  "purchase",
  "offsite_conversion.fb_pixel_purchase",
  "onsite_conversion.purchase",
  "omni_purchase",
] as const;
