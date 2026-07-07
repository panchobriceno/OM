/**
 * Meta (Facebook / Instagram) Marketing API client.
 *
 * Talks to the Graph API using the global `fetch` (Node >= 18). Authentication
 * is via a long-lived access token in META_ACCESS_TOKEN. No SDK dependency.
 *
 * The token should carry the full set of scopes in META_SCOPES for every tool
 * to work; read-only tools tolerate a read-only token.
 */
import {
  META_API_VERSION,
  META_GRAPH_BASE,
  META_LEAD_ACTION_TYPES,
  META_CONVERSION_ACTION_TYPES,
} from "../constants.js";

export class MetaError extends Error {
  constructor(
    message: string,
    readonly meta?: { type?: string; code?: number; subcode?: number; fbtrace_id?: string }
  ) {
    super(message);
    this.name = "MetaError";
  }
}

/** Whether a Meta access token is configured. */
export function metaConfigured(): boolean {
  return Boolean(process.env.META_ACCESS_TOKEN);
}

/** Whether write (create/update) operations against Meta are allowed. */
export function metaWritesAllowed(): boolean {
  // Honors "maximum permissions": writes are enabled by default. Set
  // META_ALLOW_WRITES=false to make every mutating Meta tool refuse.
  return (process.env.META_ALLOW_WRITES ?? "true").toLowerCase() !== "false";
}

function token(): string {
  const t = process.env.META_ACCESS_TOKEN;
  if (!t) {
    throw new MetaError(
      "META_ACCESS_TOKEN no está configurado. Define la variable de entorno con un token de la Marketing API (ver README, sección Meta) y reinicia el servidor."
    );
  }
  return t;
}

export type MetaParams = Record<string, string | number | boolean | undefined>;

interface RequestOptions {
  method?: "GET" | "POST" | "DELETE";
  params?: MetaParams;
  /** For POST: fields sent as application/x-www-form-urlencoded. */
  body?: MetaParams;
}

/**
 * Perform a single Graph API request and return the parsed JSON. Throws
 * MetaError with an actionable message on any API or transport failure.
 */
export async function metaRequest<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const url = new URL(`${META_GRAPH_BASE}/${META_API_VERSION}/${path.replace(/^\//, "")}`);
  const accessToken = token();

  if (opts.params) {
    for (const [k, v] of Object.entries(opts.params)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
  }

  const init: RequestInit = { method };
  if (method === "GET") {
    url.searchParams.set("access_token", accessToken);
  } else {
    const form = new URLSearchParams();
    form.set("access_token", accessToken);
    if (opts.body) {
      for (const [k, v] of Object.entries(opts.body)) {
        if (v !== undefined) form.set(k, String(v));
      }
    }
    init.body = form;
    init.headers = { "Content-Type": "application/x-www-form-urlencoded" };
  }

  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new MetaError(
      `No se pudo conectar con la Graph API de Meta: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new MetaError(`Respuesta no-JSON de Meta (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }

  if (!res.ok || (json as { error?: unknown }).error) {
    const err = (json as { error?: { message?: string; type?: string; code?: number; error_subcode?: number; fbtrace_id?: string } }).error;
    const base = err?.message ?? `HTTP ${res.status}`;
    let hint = "";
    if (err?.code === 190) hint = " (token inválido o expirado — regenera META_ACCESS_TOKEN)";
    else if (err?.code === 200 || err?.code === 10) hint = " (permiso insuficiente — el token necesita más scopes, ej. ads_management)";
    else if (err?.code === 4 || err?.code === 17 || err?.code === 613) hint = " (rate limit de Meta — reintenta más tarde)";
    throw new MetaError(`Error de Meta: ${base}${hint}`, {
      type: err?.type,
      code: err?.code,
      subcode: err?.error_subcode,
      fbtrace_id: err?.fbtrace_id,
    });
  }

  return json as T;
}

interface Paged<T> {
  data: T[];
  paging?: { cursors?: { after?: string }; next?: string };
}

/**
 * Fetch up to `max` items from a cursor-paginated edge, following `after`
 * cursors. Meta caps page size at ~100–500 depending on the edge.
 */
export async function metaPaginate<T>(
  path: string,
  params: MetaParams,
  max: number
): Promise<T[]> {
  const out: T[] = [];
  let after: string | undefined;
  // Hard cap on page fetches to avoid runaway loops.
  for (let page = 0; page < 25 && out.length < max; page++) {
    const pageParams: MetaParams = { ...params, limit: Math.min(100, max - out.length) };
    if (after) pageParams.after = after;
    const res = await metaRequest<Paged<T>>(path, { params: pageParams });
    out.push(...(res.data ?? []));
    after = res.paging?.cursors?.after;
    if (!after || !res.paging?.next) break;
  }
  return out.slice(0, max);
}

/** An entry in Meta insights `actions`/`action_values` arrays. */
export interface MetaAction {
  action_type: string;
  value: string;
}

/** Sum the values of the given action_types from an insights actions array. */
export function sumActions(actions: MetaAction[] | undefined, types: readonly string[]): number {
  if (!actions) return 0;
  const set = new Set(types);
  return actions.reduce((acc, a) => (set.has(a.action_type) ? acc + Number(a.value || 0) : acc), 0);
}

export interface NormalizedInsights {
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number;
  reach: number;
  leads: number;
  conversions: number;
  cost_per_lead: number | null;
}

/** Raw insights row shape (only the fields we request). */
export interface MetaInsightRow {
  spend?: string;
  impressions?: string;
  clicks?: string;
  ctr?: string;
  cpc?: string;
  reach?: string;
  actions?: MetaAction[];
  date_start?: string;
  date_stop?: string;
}

/** Normalize a raw Meta insights row into typed numbers plus lead/conversion counts. */
export function normalizeInsights(row: MetaInsightRow | undefined): NormalizedInsights {
  const spend = Number(row?.spend ?? 0);
  const impressions = Number(row?.impressions ?? 0);
  const clicks = Number(row?.clicks ?? 0);
  const leads = sumActions(row?.actions, META_LEAD_ACTION_TYPES);
  const conversions = sumActions(row?.actions, META_CONVERSION_ACTION_TYPES);
  return {
    spend,
    impressions,
    clicks,
    ctr: Number(row?.ctr ?? (impressions > 0 ? (clicks / impressions) * 100 : 0)),
    cpc: Number(row?.cpc ?? (clicks > 0 ? spend / clicks : 0)),
    reach: Number(row?.reach ?? 0),
    leads,
    conversions,
    cost_per_lead: leads > 0 ? spend / leads : null,
  };
}

/** Normalize an ad-account id to the `act_<id>` form Meta expects. */
export function normalizeAccountId(id: string): string {
  const trimmed = id.trim();
  return trimmed.startsWith("act_") ? trimmed : `act_${trimmed}`;
}
