/** Campaign and metrics tools for OM Ops. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { all, findById, insertRow, one, pagedQuery, run, updateRow, type Row } from "../db.js";
import { detailLines, fail, money, paginate, respond } from "../format.js";
import {
  campaignPlatform,
  campaignStatus,
  currency,
  dateStr,
  idField,
  limit,
  offset,
  responseFormat,
} from "../schemas.js";
import { READ, CREATE, UPDATE, tool } from "./register.js";

function campaignLine(c: Row): string {
  const budget = c.budget_monthly != null ? ` — ${money(Number(c.budget_monthly), c.currency as string)}/mes` : "";
  return `## ${c.name} (#${c.id}) — ${c.platform}, ${c.status}${budget}`;
}

function rowToCampaign(c: Row) {
  return {
    id: Number(c.id),
    client_id: Number(c.client_id),
    project_id: c.project_id != null ? Number(c.project_id) : null,
    name: c.name as string,
    platform: c.platform as string,
    objective: c.objective as string | null,
    budget_monthly: c.budget_monthly != null ? Number(c.budget_monthly) : null,
    currency: c.currency as string,
    status: c.status as string,
    start_date: c.start_date as string | null,
    end_date: c.end_date as string | null,
  };
}

function ctr(clicks: number, impressions: number): number {
  return impressions > 0 ? (clicks / impressions) * 100 : 0;
}

function cpl(spend: number, leads: number): number | null {
  return leads > 0 ? spend / leads : null;
}

export function registerCampaignTools(server: McpServer): void {
  tool(
    server,
    "om_list_campaigns",
    {
      title: "Listar campañas",
      description: `Lista campañas publicitarias con filtros por cliente, plataforma o estado.

Args:
  - client_id (number, opcional).
  - platform ('meta'|'google'|'tiktok'|'linkedin'|'email'|'other', opcional).
  - status ('draft'|'active'|'paused'|'ended', opcional).
  - limit, offset, response_format.

Returns (JSON): { total, count, offset, items: [{ id, client_id, name, platform, status, budget_monthly, currency }], has_more, next_offset? }`,
      inputSchema: {
        client_id: idField("cliente").optional(),
        platform: campaignPlatform.optional(),
        status: campaignStatus.optional(),
        limit,
        offset,
        response_format: responseFormat,
      },
      annotations: READ,
    },
    async ({ client_id, platform, status, limit, offset, response_format }) => {
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (client_id !== undefined) {
        where.push("client_id = ?");
        params.push(client_id);
      }
      if (platform) {
        where.push("platform = ?");
        params.push(platform);
      }
      if (status) {
        where.push("status = ?");
        params.push(status);
      }
      const { total, rows } = pagedQuery("campaigns", where, params, "id DESC", limit, offset);
      const structured = paginate(rows.map(rowToCampaign), total, offset);
      const md = [`# Campañas (${total})`, "", ...(rows.length ? rows.map(campaignLine) : ["_Sin resultados._"])].join("\n");
      return respond(response_format, md, structured);
    }
  );

  tool(
    server,
    "om_create_campaign",
    {
      title: "Crear campaña",
      description: `Crea una campaña publicitaria asociada a un cliente.

Args:
  - client_id (number, requerido).
  - name (string, requerido).
  - platform (enum, default 'meta').
  - project_id (number, opcional), objective (string, opcional).
  - budget_monthly (number, opcional), currency ('CLP'|'UF'|'USD', default 'CLP').
  - status (enum, default 'draft').
  - start_date, end_date (YYYY-MM-DD, opcional).

Returns (JSON): { campaign: { ... } }`,
      inputSchema: {
        client_id: idField("cliente"),
        name: z.string().min(1).max(200),
        platform: campaignPlatform.default("meta"),
        project_id: idField("proyecto").optional(),
        objective: z.string().max(300).optional(),
        budget_monthly: z.number().nonnegative().optional(),
        currency: currency.default("CLP"),
        status: campaignStatus.default("draft"),
        start_date: dateStr.optional(),
        end_date: dateStr.optional(),
        response_format: responseFormat,
      },
      annotations: CREATE,
    },
    async (args) => {
      if (!findById("clients", args.client_id)) {
        return fail(`Error: no existe un cliente con id ${args.client_id}.`);
      }
      const c = insertRow("campaigns", {
        client_id: args.client_id,
        name: args.name,
        platform: args.platform,
        project_id: args.project_id,
        objective: args.objective,
        budget_monthly: args.budget_monthly,
        currency: args.currency,
        status: args.status,
        start_date: args.start_date,
        end_date: args.end_date,
      });
      return respond(args.response_format, `✅ Campaña creada:\n${campaignLine(c)}`, { campaign: rowToCampaign(c) });
    }
  );

  tool(
    server,
    "om_update_campaign",
    {
      title: "Actualizar campaña",
      description: `Actualiza campos de una campaña (por ejemplo cambiar estado a 'active' o 'paused', o ajustar presupuesto). Solo cambia lo entregado.

Args:
  - campaign_id (number, requerido).
  - name, objective (string, opcional).
  - platform, status, currency (enum, opcional).
  - budget_monthly (number, opcional).
  - start_date, end_date (YYYY-MM-DD, opcional).

Returns (JSON): { campaign: { ... } }`,
      inputSchema: {
        campaign_id: idField("campaña"),
        name: z.string().min(1).max(200).optional(),
        objective: z.string().max(300).optional(),
        platform: campaignPlatform.optional(),
        status: campaignStatus.optional(),
        currency: currency.optional(),
        budget_monthly: z.number().nonnegative().optional(),
        start_date: dateStr.optional(),
        end_date: dateStr.optional(),
        response_format: responseFormat,
      },
      annotations: UPDATE,
    },
    async ({ campaign_id, response_format, ...fields }) => {
      try {
        const c = updateRow("campaigns", campaign_id, fields);
        if (!c) return fail(`Error: no existe una campaña con id ${campaign_id}.`);
        return respond(response_format, `✅ Campaña actualizada:\n${campaignLine(c)}`, { campaign: rowToCampaign(c) });
      } catch (e) {
        return fail(`Error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  );

  tool(
    server,
    "om_record_campaign_metrics",
    {
      title: "Registrar métricas de campaña",
      description: `Registra (o actualiza, upsert) las métricas de una campaña para un período dado. Si ya existen métricas para ese período, se sobreescriben.

Args:
  - campaign_id (number, requerido).
  - period (string, requerido): período de reporte, ej. '2026-07' (mes) o '2026-W27'.
  - spend (number, default 0): inversión.
  - impressions, clicks, leads, conversions (number, default 0).
  - notes (string, opcional).

Returns (JSON): { metric: { campaign_id, period, spend, impressions, clicks, leads, conversions, ctr, cost_per_lead } }`,
      inputSchema: {
        campaign_id: idField("campaña"),
        period: z.string().min(4).max(20).describe("Período de reporte, ej. '2026-07'."),
        spend: z.number().nonnegative().default(0),
        impressions: z.number().int().nonnegative().default(0),
        clicks: z.number().int().nonnegative().default(0),
        leads: z.number().int().nonnegative().default(0),
        conversions: z.number().int().nonnegative().default(0),
        notes: z.string().max(1000).optional(),
        response_format: responseFormat,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const campaign = findById("campaigns", args.campaign_id);
      if (!campaign) return fail(`Error: no existe una campaña con id ${args.campaign_id}.`);
      run(
        `INSERT INTO campaign_metrics (campaign_id, period, spend, impressions, clicks, leads, conversions, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(campaign_id, period) DO UPDATE SET
           spend=excluded.spend, impressions=excluded.impressions, clicks=excluded.clicks,
           leads=excluded.leads, conversions=excluded.conversions, notes=excluded.notes,
           updated_at=datetime('now')`,
        [
          args.campaign_id,
          args.period,
          args.spend,
          args.impressions,
          args.clicks,
          args.leads,
          args.conversions,
          args.notes ?? null,
        ]
      );
      const costPerLead = cpl(args.spend, args.leads);
      const structured = {
        metric: {
          campaign_id: args.campaign_id,
          period: args.period,
          spend: args.spend,
          impressions: args.impressions,
          clicks: args.clicks,
          leads: args.leads,
          conversions: args.conversions,
          ctr: Number(ctr(args.clicks, args.impressions).toFixed(2)),
          cost_per_lead: costPerLead != null ? Number(costPerLead.toFixed(0)) : null,
        },
      };
      const md = [
        `✅ Métricas registradas para "${campaign.name}" — ${args.period}`,
        ...detailLines([
          ["Inversión", money(args.spend, campaign.currency as string)],
          ["Impresiones", args.impressions.toLocaleString("es-CL")],
          ["Clics", `${args.clicks.toLocaleString("es-CL")} (CTR ${structured.metric.ctr}%)`],
          ["Leads", args.leads],
          ["Costo por lead", costPerLead != null ? money(costPerLead, campaign.currency as string) : "—"],
          ["Conversiones", args.conversions],
        ]),
      ].join("\n");
      return respond(args.response_format, md, structured);
    }
  );

  tool(
    server,
    "om_get_campaign_report",
    {
      title: "Reporte de campaña",
      description: `Genera un reporte de rendimiento de una campaña con el historial de métricas por período y los totales agregados (inversión, leads, CTR promedio, costo por lead).

Args:
  - campaign_id (number, requerido).
  - response_format ('markdown'|'json').

Returns (JSON): { campaign, periods: [{ period, spend, impressions, clicks, leads, conversions, ctr, cost_per_lead }], totals: { spend, impressions, clicks, leads, conversions, ctr, cost_per_lead } }`,
      inputSchema: {
        campaign_id: idField("campaña"),
        response_format: responseFormat,
      },
      annotations: READ,
    },
    async ({ campaign_id, response_format }) => {
      const campaign = findById("campaigns", campaign_id);
      if (!campaign) return fail(`Error: no existe una campaña con id ${campaign_id}.`);
      const metrics = all("SELECT * FROM campaign_metrics WHERE campaign_id = ? ORDER BY period ASC", [campaign_id]);
      const agg = one(
        `SELECT COALESCE(SUM(spend),0) s, COALESCE(SUM(impressions),0) i, COALESCE(SUM(clicks),0) cl,
                COALESCE(SUM(leads),0) l, COALESCE(SUM(conversions),0) co FROM campaign_metrics WHERE campaign_id = ?`,
        [campaign_id]
      );
      const cur = campaign.currency as string;
      const totalSpend = Number(agg?.s ?? 0);
      const totalImpr = Number(agg?.i ?? 0);
      const totalClicks = Number(agg?.cl ?? 0);
      const totalLeads = Number(agg?.l ?? 0);
      const totalConv = Number(agg?.co ?? 0);
      const periods = metrics.map((m) => ({
        period: m.period as string,
        spend: Number(m.spend),
        impressions: Number(m.impressions),
        clicks: Number(m.clicks),
        leads: Number(m.leads),
        conversions: Number(m.conversions),
        ctr: Number(ctr(Number(m.clicks), Number(m.impressions)).toFixed(2)),
        cost_per_lead: cpl(Number(m.spend), Number(m.leads)) != null
          ? Number((Number(m.spend) / Number(m.leads)).toFixed(0))
          : null,
      }));
      const totalCpl = cpl(totalSpend, totalLeads);
      const structured = {
        campaign: rowToCampaign(campaign),
        periods,
        totals: {
          spend: totalSpend,
          impressions: totalImpr,
          clicks: totalClicks,
          leads: totalLeads,
          conversions: totalConv,
          ctr: Number(ctr(totalClicks, totalImpr).toFixed(2)),
          cost_per_lead: totalCpl != null ? Number(totalCpl.toFixed(0)) : null,
        },
      };
      const md = [
        `# Reporte: ${campaign.name} (#${campaign.id})`,
        `Plataforma ${campaign.platform} · estado ${campaign.status}`,
        "",
        "| Período | Inversión | Impr. | Clics | CTR | Leads | CPL |",
        "|---|--:|--:|--:|--:|--:|--:|",
        ...(periods.length
          ? periods.map(
              (p) =>
                `| ${p.period} | ${money(p.spend, cur)} | ${p.impressions.toLocaleString("es-CL")} | ${p.clicks.toLocaleString("es-CL")} | ${p.ctr}% | ${p.leads} | ${p.cost_per_lead != null ? money(p.cost_per_lead, cur) : "—"} |`
            )
          : ["| _sin datos_ | | | | | | |"]),
        "",
        `**Totales:** ${money(totalSpend, cur)} invertidos · ${totalLeads} leads · CTR ${structured.totals.ctr}% · CPL ${totalCpl != null ? money(totalCpl, cur) : "—"}`,
      ].join("\n");
      return respond(response_format, md, structured);
    }
  );
}
