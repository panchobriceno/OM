/**
 * Meta (Facebook / Instagram) Ads tools for OM Ops.
 *
 * These talk to the live Meta Marketing API using META_ACCESS_TOKEN. Read tools
 * pull accounts / campaigns / insights; write tools create and modify live
 * campaigns (they change real ad delivery and spend, so they are annotated
 * destructive and can be disabled with META_ALLOW_WRITES=false).
 *
 * `om_meta_sync_campaign` bridges Meta into the local OM Ops DB: it upserts a
 * Meta campaign into `campaigns` and records a period's insights into
 * `campaign_metrics`, so the rest of the OM Ops tools (reports, overview) see it.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { fail, money, respond } from "../format.js";
import { currency, idField, limit, responseFormat } from "../schemas.js";
import { META_SCOPES } from "../constants.js";
import { findById, one, run, type Row } from "../db.js";
import {
  MetaError,
  metaConfigured,
  metaWritesAllowed,
  metaPaginate,
  metaRequest,
  normalizeAccountId,
  normalizeInsights,
  type MetaInsightRow,
} from "../services/meta.js";
import { READ, CREATE, tool, type ToolAnnotations } from "./register.js";

const META_WRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

const META_READ: ToolAnnotations = { ...READ, openWorldHint: true };

/** Guard: wrap a handler so it fails cleanly when the token is missing. */
function needsToken<T>(fn: () => Promise<T>): Promise<T> | ReturnType<typeof fail> {
  if (!metaConfigured()) {
    return fail(
      "Meta no está configurado. Define META_ACCESS_TOKEN (Marketing API) para usar las herramientas om_meta_*. Usa om_meta_check_connection para ver el estado."
    );
  }
  return fn();
}

function metaFail(e: unknown) {
  if (e instanceof MetaError) return fail(e.message);
  return fail(`Error inesperado con Meta: ${e instanceof Error ? e.message : String(e)}`);
}

export function registerMetaTools(server: McpServer): void {
  tool(
    server,
    "om_meta_check_connection",
    {
      title: "Meta: verificar conexión",
      description: `Verifica el estado de la integración con Meta: si hay token, a qué usuario/negocio pertenece, cuántas cuentas publicitarias son accesibles, si las escrituras están habilitadas, y (si hay app configurada) qué permisos tiene el token. Úsalo primero para diagnosticar problemas de configuración o permisos.

Args:
  - response_format ('markdown'|'json').

Returns (JSON): { configured, writes_enabled, api_version, user?: { id, name }, ad_accounts_count?, granted_scopes?: string[], required_scopes: string[] }`,
      inputSchema: { response_format: responseFormat },
      annotations: META_READ,
    },
    async ({ response_format }) => {
      const required = [...META_SCOPES];
      if (!metaConfigured()) {
        const structured = {
          configured: false,
          writes_enabled: metaWritesAllowed(),
          required_scopes: required,
        };
        const md = [
          "# Meta: no configurado",
          "",
          "Falta `META_ACCESS_TOKEN`. Genera un token de la Marketing API con los scopes:",
          ...required.map((s) => `- \`${s}\``),
        ].join("\n");
        return respond(response_format, md, structured);
      }
      try {
        const me = await metaRequest<{ id: string; name?: string }>("me", { params: { fields: "id,name" } });
        const accounts = await metaRequest<{ data: unknown[]; summary?: { total_count?: number } }>("me/adaccounts", {
          params: { fields: "id", limit: 1, summary: "total_count" },
        });
        let grantedScopes: string[] | undefined;
        const appId = process.env.META_APP_ID;
        const appSecret = process.env.META_APP_SECRET;
        if (appId && appSecret) {
          try {
            const dbg = await metaRequest<{ data?: { scopes?: string[] } }>("debug_token", {
              params: { input_token: process.env.META_ACCESS_TOKEN!, access_token: `${appId}|${appSecret}` },
            });
            grantedScopes = dbg.data?.scopes;
          } catch {
            /* debug_token is best-effort */
          }
        }
        const structured = {
          configured: true,
          writes_enabled: metaWritesAllowed(),
          api_version: process.env.META_API_VERSION ?? "v21.0",
          user: { id: me.id, name: me.name ?? null },
          ad_accounts_count: accounts.summary?.total_count ?? accounts.data?.length ?? 0,
          ...(grantedScopes ? { granted_scopes: grantedScopes } : {}),
          required_scopes: required,
        };
        const missing = grantedScopes ? required.filter((s) => !grantedScopes!.includes(s)) : [];
        const md = [
          "# Meta: conectado ✅",
          `- Usuario: ${me.name ?? "—"} (${me.id})`,
          `- Cuentas publicitarias accesibles: ${structured.ad_accounts_count}`,
          `- Escrituras habilitadas: ${structured.writes_enabled ? "sí" : "no (META_ALLOW_WRITES=false)"}`,
          `- API: ${structured.api_version}`,
          grantedScopes ? `- Scopes otorgados: ${grantedScopes.length}` : "- Scopes: define META_APP_ID/META_APP_SECRET para inspeccionarlos",
          missing.length ? `\n⚠️ Faltan scopes recomendados: ${missing.map((s) => `\`${s}\``).join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        return respond(response_format, md, structured);
      } catch (e) {
        return metaFail(e);
      }
    }
  );

  tool(
    server,
    "om_meta_list_ad_accounts",
    {
      title: "Meta: listar cuentas publicitarias",
      description: `Lista las cuentas publicitarias (ad accounts) accesibles por el token, con su estado, moneda y gasto acumulado.

Args:
  - limit (number): máximo de cuentas (1-100, default 20).
  - response_format ('markdown'|'json').

Returns (JSON): { count, items: [{ id, account_id, name, account_status, currency, amount_spent, balance }] }

Nota: 'amount_spent' y 'balance' vienen en la unidad mínima de la moneda (ej. centavos).`,
      inputSchema: { limit, response_format: responseFormat },
      annotations: META_READ,
    },
    async ({ limit, response_format }) =>
      needsToken(async () => {
        try {
          const rows = await metaPaginate<{
            id: string;
            account_id?: string;
            name?: string;
            account_status?: number;
            currency?: string;
            amount_spent?: string;
            balance?: string;
          }>("me/adaccounts", { fields: "id,account_id,name,account_status,currency,amount_spent,balance" }, limit);
          const items = rows.map((r) => ({
            id: r.id,
            account_id: r.account_id ?? r.id.replace(/^act_/, ""),
            name: r.name ?? null,
            account_status: r.account_status ?? null,
            currency: r.currency ?? null,
            amount_spent: r.amount_spent != null ? Number(r.amount_spent) : null,
            balance: r.balance != null ? Number(r.balance) : null,
          }));
          const md = [
            `# Cuentas publicitarias de Meta (${items.length})`,
            "",
            ...(items.length
              ? items.map((a) => `- **${a.name ?? a.id}** (${a.id}) — ${a.currency ?? "?"}, estado ${a.account_status ?? "?"}`)
              : ["_Sin cuentas accesibles._"]),
          ].join("\n");
          return respond(response_format, md, { count: items.length, items });
        } catch (e) {
          return metaFail(e);
        }
      })
  );

  tool(
    server,
    "om_meta_list_campaigns",
    {
      title: "Meta: listar campañas",
      description: `Lista las campañas de una cuenta publicitaria de Meta, con su estado efectivo, objetivo y presupuesto.

Args:
  - ad_account_id (string, requerido): id de la cuenta, con o sin prefijo 'act_'.
  - effective_status (string[], opcional): filtra por estado, ej. ['ACTIVE','PAUSED'].
  - limit (number): máximo de campañas (default 20).
  - response_format ('markdown'|'json').

Returns (JSON): { count, ad_account_id, items: [{ id, name, status, effective_status, objective, daily_budget, lifetime_budget }] }`,
      inputSchema: {
        ad_account_id: z.string().min(1).describe("Id de la cuenta publicitaria (act_123 o 123)."),
        effective_status: z
          .array(z.string())
          .optional()
          .describe("Filtra por estado efectivo, ej. ['ACTIVE','PAUSED']."),
        limit,
        response_format: responseFormat,
      },
      annotations: META_READ,
    },
    async ({ ad_account_id, effective_status, limit, response_format }) =>
      needsToken(async () => {
        try {
          const acct = normalizeAccountId(ad_account_id);
          const params: Record<string, string | number> = {
            fields: "id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time",
          };
          if (effective_status?.length) params.effective_status = JSON.stringify(effective_status);
          const rows = await metaPaginate<Row & Record<string, string>>(`${acct}/campaigns`, params, limit);
          const items = rows.map((c) => ({
            id: c.id as string,
            name: (c.name as string) ?? null,
            status: (c.status as string) ?? null,
            effective_status: (c.effective_status as string) ?? null,
            objective: (c.objective as string) ?? null,
            daily_budget: c.daily_budget != null ? Number(c.daily_budget) : null,
            lifetime_budget: c.lifetime_budget != null ? Number(c.lifetime_budget) : null,
          }));
          const md = [
            `# Campañas Meta · ${acct} (${items.length})`,
            "",
            ...(items.length
              ? items.map((c) => `- **${c.name}** (${c.id}) — ${c.effective_status ?? c.status}, objetivo ${c.objective ?? "?"}`)
              : ["_Sin campañas._"]),
          ].join("\n");
          return respond(response_format, md, { count: items.length, ad_account_id: acct, items });
        } catch (e) {
          return metaFail(e);
        }
      })
  );

  tool(
    server,
    "om_meta_get_insights",
    {
      title: "Meta: métricas / insights",
      description: `Obtiene métricas de rendimiento (insights) de una cuenta o campaña de Meta para un rango de fechas o preset. Extrae inversión, impresiones, clics, CTR, CPC, leads y conversiones (leyendo el arreglo 'actions').

Args:
  - object_id (string, requerido): id de campaña, adset, ad o cuenta ('act_123').
  - date_preset (string, opcional): ej. 'today','yesterday','last_7d','last_30d','this_month','last_month','maximum'. Se ignora si entregas time_range.
  - since, until (YYYY-MM-DD, opcional): rango explícito (ambos requeridos si usas rango).
  - level ('account'|'campaign'|'adset'|'ad', default 'campaign').
  - response_format ('markdown'|'json').

Returns (JSON): { object_id, period, insights: { spend, impressions, clicks, ctr, cpc, reach, leads, conversions, cost_per_lead } }`,
      inputSchema: {
        object_id: z.string().min(1).describe("Id de campaña/adset/ad/cuenta."),
        date_preset: z.string().optional().describe("Preset de fechas de Meta, ej. 'last_30d'."),
        since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        level: z.enum(["account", "campaign", "adset", "ad"]).default("campaign"),
        response_format: responseFormat,
      },
      annotations: META_READ,
    },
    async ({ object_id, date_preset, since, until, level, response_format }) =>
      needsToken(async () => {
        if ((since && !until) || (!since && until)) {
          return fail("Error: para un rango explícito debes entregar 'since' y 'until' juntos (YYYY-MM-DD).");
        }
        try {
          const params: Record<string, string | number> = {
            level,
            fields: "spend,impressions,clicks,ctr,cpc,reach,actions",
          };
          if (since && until) {
            params.time_range = JSON.stringify({ since, until });
          } else {
            params.date_preset = date_preset ?? "last_30d";
          }
          const res = await metaRequest<{ data: MetaInsightRow[] }>(`${object_id}/insights`, { params });
          const row = res.data?.[0];
          const n = normalizeInsights(row);
          const structured = {
            object_id,
            period: since && until ? `${since}..${until}` : (date_preset ?? "last_30d"),
            insights: {
              spend: n.spend,
              impressions: n.impressions,
              clicks: n.clicks,
              ctr: Number(n.ctr.toFixed(2)),
              cpc: Number(n.cpc.toFixed(2)),
              reach: n.reach,
              leads: n.leads,
              conversions: n.conversions,
              cost_per_lead: n.cost_per_lead != null ? Number(n.cost_per_lead.toFixed(2)) : null,
            },
          };
          const md = [
            `# Insights Meta · ${object_id}`,
            `Período: ${structured.period}`,
            "",
            `- Inversión: ${n.spend}`,
            `- Impresiones: ${n.impressions.toLocaleString("es-CL")}`,
            `- Clics: ${n.clicks.toLocaleString("es-CL")} (CTR ${structured.insights.ctr}%)`,
            `- Leads: ${n.leads} · CPL: ${structured.insights.cost_per_lead ?? "—"}`,
            `- Conversiones: ${n.conversions}`,
          ].join("\n");
          return respond(response_format, md, structured);
        } catch (e) {
          return metaFail(e);
        }
      })
  );

  tool(
    server,
    "om_meta_update_campaign",
    {
      title: "Meta: actualizar campaña (LIVE)",
      description: `⚠️ MODIFICA UNA CAMPAÑA PUBLICITARIA REAL EN META. Cambia entrega y/o gasto en vivo. Requiere el scope 'ads_management' y META_ALLOW_WRITES!=false. Confirma con el usuario antes de usarla.

Permite pausar/activar una campaña y/o ajustar su presupuesto o nombre.

Args:
  - campaign_id (string, requerido).
  - status ('ACTIVE'|'PAUSED'|'ARCHIVED', opcional).
  - name (string, opcional).
  - daily_budget (number, opcional): presupuesto diario en la unidad mínima de la moneda (ej. centavos/pesos según cuenta).
  - lifetime_budget (number, opcional): presupuesto total, misma unidad.
  - response_format ('markdown'|'json').

Returns (JSON): { campaign_id, updated: true, applied: {..} }`,
      inputSchema: {
        campaign_id: z.string().min(1),
        status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
        name: z.string().min(1).max(400).optional(),
        daily_budget: z.number().int().positive().optional(),
        lifetime_budget: z.number().int().positive().optional(),
        response_format: responseFormat,
      },
      annotations: META_WRITE,
    },
    async ({ campaign_id, response_format, ...fields }) =>
      needsToken(async () => {
        if (!metaWritesAllowed()) {
          return fail("Escrituras a Meta deshabilitadas (META_ALLOW_WRITES=false). Habilítalas para modificar campañas.");
        }
        const body: Record<string, string | number> = {};
        if (fields.status) body.status = fields.status;
        if (fields.name) body.name = fields.name;
        if (fields.daily_budget) body.daily_budget = fields.daily_budget;
        if (fields.lifetime_budget) body.lifetime_budget = fields.lifetime_budget;
        if (Object.keys(body).length === 0) {
          return fail("Error: entrega al menos un campo a cambiar (status, name, daily_budget o lifetime_budget).");
        }
        try {
          await metaRequest(campaign_id, { method: "POST", body });
          const structured = { campaign_id, updated: true, applied: body };
          return respond(response_format, `✅ Campaña Meta ${campaign_id} actualizada: ${JSON.stringify(body)}`, structured);
        } catch (e) {
          return metaFail(e);
        }
      })
  );

  tool(
    server,
    "om_meta_create_campaign",
    {
      title: "Meta: crear campaña (LIVE)",
      description: `⚠️ CREA UNA CAMPAÑA PUBLICITARIA REAL EN META. Requiere 'ads_management' y META_ALLOW_WRITES!=false. Se crea en estado PAUSED por defecto para evitar gasto accidental. Confirma con el usuario antes de usarla.

Args:
  - ad_account_id (string, requerido): cuenta donde crear (act_123 o 123).
  - name (string, requerido).
  - objective (string, requerido): objetivo ODAX, ej. 'OUTCOME_LEADS','OUTCOME_SALES','OUTCOME_TRAFFIC','OUTCOME_AWARENESS','OUTCOME_ENGAGEMENT','OUTCOME_APP_PROMOTION'.
  - status ('ACTIVE'|'PAUSED', default 'PAUSED').
  - special_ad_categories (string[], default []): ej. ['HOUSING','EMPLOYMENT','CREDIT','ISSUES_ELECTIONS_POLITICS'] o [] si no aplica.
  - daily_budget (number, opcional): presupuesto diario a nivel campaña (CBO), unidad mínima de la moneda.
  - response_format ('markdown'|'json').

Returns (JSON): { campaign_id, ad_account_id, name, status }`,
      inputSchema: {
        ad_account_id: z.string().min(1),
        name: z.string().min(1).max(400),
        objective: z.string().min(1).describe("Objetivo ODAX, ej. 'OUTCOME_LEADS'."),
        status: z.enum(["ACTIVE", "PAUSED"]).default("PAUSED"),
        special_ad_categories: z.array(z.string()).default([]),
        daily_budget: z.number().int().positive().optional(),
        response_format: responseFormat,
      },
      annotations: { ...META_WRITE, destructiveHint: false },
    },
    async ({ ad_account_id, response_format, ...fields }) =>
      needsToken(async () => {
        if (!metaWritesAllowed()) {
          return fail("Escrituras a Meta deshabilitadas (META_ALLOW_WRITES=false).");
        }
        try {
          const acct = normalizeAccountId(ad_account_id);
          const body: Record<string, string | number> = {
            name: fields.name,
            objective: fields.objective,
            status: fields.status,
            special_ad_categories: JSON.stringify(fields.special_ad_categories),
          };
          if (fields.daily_budget) body.daily_budget = fields.daily_budget;
          const res = await metaRequest<{ id: string }>(`${acct}/campaigns`, { method: "POST", body });
          const structured = { campaign_id: res.id, ad_account_id: acct, name: fields.name, status: fields.status };
          return respond(
            response_format,
            `✅ Campaña Meta creada: "${fields.name}" (${res.id}) en estado ${fields.status}.`,
            structured
          );
        } catch (e) {
          return metaFail(e);
        }
      })
  );

  tool(
    server,
    "om_meta_sync_campaign",
    {
      title: "Meta: sincronizar campaña a OM Ops",
      description: `Trae una campaña de Meta al OM Ops local: crea o actualiza la campaña en la tabla interna y registra las métricas del período indicado (upsert) para que reportes y panorama la incluyan. Combina om_meta_get_insights + om_create_campaign/om_record_campaign_metrics en un solo paso.

Args:
  - meta_campaign_id (string, requerido): id de la campaña en Meta.
  - client_id (number, requerido): cliente de OM Ops al que asociarla.
  - period (string, requerido): etiqueta del período local, ej. '2026-07'.
  - since, until (YYYY-MM-DD, opcional): rango de insights; si se omite usa date_preset.
  - date_preset (string, default 'last_30d'): usado si no hay rango explícito.
  - project_id (number, opcional).
  - response_format ('markdown'|'json').

Returns (JSON): { campaign: { id, name }, metric: { period, spend, impressions, clicks, leads, conversions, ctr, cost_per_lead }, created }`,
      inputSchema: {
        meta_campaign_id: z.string().min(1),
        client_id: idField("cliente"),
        period: z.string().min(4).max(20),
        since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        date_preset: z.string().default("last_30d"),
        project_id: idField("proyecto").optional(),
        currency: currency.default("CLP"),
        response_format: responseFormat,
      },
      annotations: { ...CREATE, openWorldHint: true },
    },
    async (args) =>
      needsToken(async () => {
        if (!findById("clients", args.client_id)) {
          return fail(`Error: no existe un cliente con id ${args.client_id} en OM Ops.`);
        }
        try {
          // 1. Fetch campaign metadata + insights from Meta.
          const meta = await metaRequest<{ id: string; name?: string; effective_status?: string; objective?: string; daily_budget?: string }>(
            args.meta_campaign_id,
            { params: { fields: "id,name,effective_status,objective,daily_budget" } }
          );
          const insParams: Record<string, string> = { level: "campaign", fields: "spend,impressions,clicks,ctr,cpc,reach,actions" };
          if (args.since && args.until) insParams.time_range = JSON.stringify({ since: args.since, until: args.until });
          else insParams.date_preset = args.date_preset;
          const ins = await metaRequest<{ data: MetaInsightRow[] }>(`${args.meta_campaign_id}/insights`, { params: insParams });
          const n = normalizeInsights(ins.data?.[0]);

          // 2. Upsert into local campaigns (match by client + external id embedded in objective note or name).
          const existing = one(
            "SELECT * FROM campaigns WHERE client_id = ? AND name = ? AND platform = 'meta'",
            [args.client_id, meta.name ?? args.meta_campaign_id]
          );
          const statusMap: Record<string, string> = { ACTIVE: "active", PAUSED: "paused", ARCHIVED: "ended", DELETED: "ended" };
          const localStatus = statusMap[meta.effective_status ?? ""] ?? "active";
          let campaignId: number;
          let created = false;
          if (existing) {
            campaignId = Number(existing.id);
            run(
              "UPDATE campaigns SET status = ?, objective = COALESCE(?, objective), project_id = COALESCE(?, project_id), updated_at = datetime('now') WHERE id = ?",
              [localStatus, meta.objective ?? null, args.project_id ?? null, campaignId]
            );
          } else {
            const ins2 = run(
              `INSERT INTO campaigns (client_id, project_id, name, platform, objective, budget_monthly, currency, status)
               VALUES (?, ?, ?, 'meta', ?, ?, ?, ?)`,
              [
                args.client_id,
                args.project_id ?? null,
                meta.name ?? args.meta_campaign_id,
                meta.objective ?? null,
                meta.daily_budget != null ? Number(meta.daily_budget) * 30 : null,
                args.currency,
                localStatus,
              ]
            );
            campaignId = ins2.lastInsertRowid;
            created = true;
          }

          // 3. Upsert metrics for the period.
          run(
            `INSERT INTO campaign_metrics (campaign_id, period, spend, impressions, clicks, leads, conversions, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(campaign_id, period) DO UPDATE SET spend=excluded.spend, impressions=excluded.impressions,
               clicks=excluded.clicks, leads=excluded.leads, conversions=excluded.conversions, notes=excluded.notes,
               updated_at=datetime('now')`,
            [
              campaignId,
              args.period,
              n.spend,
              Math.round(n.impressions),
              Math.round(n.clicks),
              Math.round(n.leads),
              Math.round(n.conversions),
              `Sincronizado desde Meta ${args.meta_campaign_id}`,
            ]
          );

          const structured = {
            campaign: { id: campaignId, name: meta.name ?? args.meta_campaign_id },
            metric: {
              period: args.period,
              spend: n.spend,
              impressions: Math.round(n.impressions),
              clicks: Math.round(n.clicks),
              leads: Math.round(n.leads),
              conversions: Math.round(n.conversions),
              ctr: Number(n.ctr.toFixed(2)),
              cost_per_lead: n.cost_per_lead != null ? Number(n.cost_per_lead.toFixed(2)) : null,
            },
            created,
          };
          const md = [
            `✅ Campaña ${created ? "creada" : "actualizada"} en OM Ops: "${structured.campaign.name}" (#${campaignId})`,
            `Período ${args.period}: ${money(n.spend, args.currency)} · ${structured.metric.leads} leads · CTR ${structured.metric.ctr}% · CPL ${structured.metric.cost_per_lead ?? "—"}`,
          ].join("\n");
          return respond(args.response_format, md, structured);
        } catch (e) {
          return metaFail(e);
        }
      })
  );
}
