/** Cross-cutting overview / workflow tools for OM Ops. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { all, one } from "../db.js";
import { money, respond } from "../format.js";
import { responseFormat } from "../schemas.js";
import { READ, tool } from "./register.js";

export function registerDashboardTools(server: McpServer): void {
  tool(
    server,
    "om_get_agency_overview",
    {
      title: "Panorama de la agencia",
      description: `Entrega un panorama operativo de la agencia en un solo lugar: clientes por estado, MRR (ingreso recurrente mensual) estimado por moneda, proyectos activos, tareas abiertas y vencidas, campañas activas con inversión mensual, y facturas impagas/vencidas.

Usar cuando el usuario pide un "resumen", "estado general", "cómo vamos", "dashboard" o "panorama" de la agencia. No requiere parámetros de entidad.

Args:
  - response_format ('markdown'|'json'): formato de salida (default markdown).

Returns (JSON): {
    clients: { total, by_status: {..} },
    mrr_by_currency: { CLP: number, UF: number, USD: number },
    projects: { active },
    tasks: { open, overdue },
    campaigns: { active, monthly_budget_by_currency: {..} },
    invoices: { unpaid_count, unpaid_total_by_currency: {..}, overdue_count }
  }`,
      inputSchema: {
        response_format: responseFormat,
      },
      annotations: READ,
    },
    async ({ response_format }) => {
      const clientsByStatus = all("SELECT status, COUNT(*) n FROM clients GROUP BY status");
      const totalClients = clientsByStatus.reduce((a, r) => a + Number(r.n), 0);
      const mrr = all(
        "SELECT currency, COALESCE(SUM(monthly_fee),0) total FROM clients WHERE status='active' AND monthly_fee IS NOT NULL GROUP BY currency"
      );
      const activeProjects = Number(one("SELECT COUNT(*) n FROM projects WHERE status='active'")?.n ?? 0);
      const openTasks = Number(
        one("SELECT COUNT(*) n FROM tasks WHERE status IN ('todo','in_progress','blocked')")?.n ?? 0
      );
      const overdueTasks = Number(
        one("SELECT COUNT(*) n FROM tasks WHERE due_date IS NOT NULL AND due_date < date('now') AND status NOT IN ('done','cancelled')")?.n ?? 0
      );
      const activeCampaigns = Number(one("SELECT COUNT(*) n FROM campaigns WHERE status='active'")?.n ?? 0);
      const campaignBudget = all(
        "SELECT currency, COALESCE(SUM(budget_monthly),0) total FROM campaigns WHERE status='active' AND budget_monthly IS NOT NULL GROUP BY currency"
      );
      const unpaid = all(
        "SELECT currency, COALESCE(SUM(amount),0) total, COUNT(*) n FROM invoices WHERE status IN ('sent','overdue') GROUP BY currency"
      );
      const overdueInvoices = Number(one("SELECT COUNT(*) n FROM invoices WHERE status='overdue'")?.n ?? 0);

      const byStatus: Record<string, number> = {};
      for (const r of clientsByStatus) byStatus[r.status as string] = Number(r.n);
      const mapCurrency = (rows: typeof mrr) => {
        const m: Record<string, number> = {};
        for (const r of rows) m[r.currency as string] = Number(r.total);
        return m;
      };
      const mrrMap = mapCurrency(mrr);
      const budgetMap = mapCurrency(campaignBudget);
      const unpaidMap: Record<string, number> = {};
      let unpaidCount = 0;
      for (const r of unpaid) {
        unpaidMap[r.currency as string] = Number(r.total);
        unpaidCount += Number(r.n);
      }

      const structured = {
        clients: { total: totalClients, by_status: byStatus },
        mrr_by_currency: mrrMap,
        projects: { active: activeProjects },
        tasks: { open: openTasks, overdue: overdueTasks },
        campaigns: { active: activeCampaigns, monthly_budget_by_currency: budgetMap },
        invoices: { unpaid_count: unpaidCount, unpaid_total_by_currency: unpaidMap, overdue_count: overdueInvoices },
      };

      const fmtMap = (m: Record<string, number>) => {
        const entries = Object.entries(m);
        return entries.length ? entries.map(([cur, v]) => money(v, cur)).join(" · ") : "—";
      };
      const md = [
        "# Panorama OM Ops",
        "",
        `## Clientes: ${totalClients}`,
        ...Object.entries(byStatus).map(([s, n]) => `- ${s}: ${n}`),
        "",
        `## MRR (clientes activos): ${fmtMap(mrrMap)}`,
        "",
        `## Operación`,
        `- Proyectos activos: ${activeProjects}`,
        `- Tareas abiertas: ${openTasks} (vencidas: ${overdueTasks})`,
        `- Campañas activas: ${activeCampaigns} — presupuesto mensual: ${fmtMap(budgetMap)}`,
        "",
        `## Cobranza`,
        `- Facturas impagas: ${unpaidCount} — ${fmtMap(unpaidMap)}`,
        `- De ellas vencidas: ${overdueInvoices}`,
      ].join("\n");
      return respond(response_format, md, structured);
    }
  );
}
