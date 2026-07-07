/** Invoicing / billing tools for OM Ops. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { findById, insertRow, pagedQuery, updateRow, type Row } from "../db.js";
import { detailLines, fail, money, paginate, respond } from "../format.js";
import {
  currency,
  dateStr,
  idField,
  invoiceStatus,
  limit,
  offset,
  responseFormat,
} from "../schemas.js";
import { UNPAID_INVOICE_STATUSES } from "../constants.js";
import { READ, CREATE, UPDATE, tool } from "./register.js";

function invoiceLine(i: Row): string {
  const overdue = i.status === "overdue" ? " ⚠️" : "";
  return `## ${i.number ? i.number : `Factura #${i.id}`}${overdue} — ${money(Number(i.amount), i.currency as string)} · ${i.status}`;
}

function rowToInvoice(i: Row) {
  return {
    id: Number(i.id),
    client_id: Number(i.client_id),
    number: i.number as string | null,
    description: i.description as string | null,
    amount: Number(i.amount),
    currency: i.currency as string,
    issue_date: i.issue_date as string | null,
    due_date: i.due_date as string | null,
    paid_date: i.paid_date as string | null,
    status: i.status as string,
  };
}

export function registerInvoiceTools(server: McpServer): void {
  tool(
    server,
    "om_list_invoices",
    {
      title: "Listar facturas",
      description: `Lista facturas con filtros por cliente, estado, o solo impagas. Incluye el monto total de la selección.

Args:
  - client_id (number, opcional).
  - status ('draft'|'sent'|'paid'|'overdue'|'void', opcional).
  - unpaid_only (boolean, default false): solo facturas 'sent' u 'overdue'.
  - limit, offset, response_format.

Returns (JSON): { total, count, offset, sum_amount, items: [{ id, client_id, number, amount, currency, status, issue_date, due_date, paid_date }], has_more, next_offset? }`,
      inputSchema: {
        client_id: idField("cliente").optional(),
        status: invoiceStatus.optional(),
        unpaid_only: z.boolean().default(false).describe("Solo facturas pendientes de pago."),
        limit,
        offset,
        response_format: responseFormat,
      },
      annotations: READ,
    },
    async ({ client_id, status, unpaid_only, limit, offset, response_format }) => {
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (client_id !== undefined) {
        where.push("client_id = ?");
        params.push(client_id);
      }
      if (status) {
        where.push("status = ?");
        params.push(status);
      }
      if (unpaid_only) {
        where.push(`status IN (${UNPAID_INVOICE_STATUSES.map(() => "?").join(",")})`);
        params.push(...UNPAID_INVOICE_STATUSES);
      }
      const { total, rows } = pagedQuery("invoices", where, params, "issue_date DESC, id DESC", limit, offset);
      const sumAmount = rows.reduce((acc, r) => acc + Number(r.amount), 0);
      const structured = { ...paginate(rows.map(rowToInvoice), total, offset), sum_amount: sumAmount };
      const md = [
        `# Facturas (${total})`,
        rows.length ? `Suma de esta página: ${money(sumAmount, (rows[0].currency as string) ?? "CLP")}` : "",
        "",
        ...(rows.length ? rows.map(invoiceLine) : ["_Sin resultados._"]),
      ]
        .filter((l) => l !== "")
        .join("\n");
      return respond(response_format, md, structured);
    }
  );

  tool(
    server,
    "om_create_invoice",
    {
      title: "Crear factura",
      description: `Crea una factura para un cliente.

Args:
  - client_id (number, requerido).
  - amount (number, requerido): monto.
  - currency ('CLP'|'UF'|'USD', default 'CLP').
  - number, description (string, opcional).
  - status (enum, default 'draft').
  - issue_date, due_date (YYYY-MM-DD, opcional).

Returns (JSON): { invoice: { ... } }`,
      inputSchema: {
        client_id: idField("cliente"),
        amount: z.number().nonnegative().describe("Monto de la factura."),
        currency: currency.default("CLP"),
        number: z.string().max(60).optional().describe("Número/folio de la factura."),
        description: z.string().max(1000).optional(),
        status: invoiceStatus.default("draft"),
        issue_date: dateStr.optional(),
        due_date: dateStr.optional(),
        response_format: responseFormat,
      },
      annotations: CREATE,
    },
    async (args) => {
      if (!findById("clients", args.client_id)) {
        return fail(`Error: no existe un cliente con id ${args.client_id}.`);
      }
      const i = insertRow("invoices", {
        client_id: args.client_id,
        amount: args.amount,
        currency: args.currency,
        number: args.number,
        description: args.description,
        status: args.status,
        issue_date: args.issue_date,
        due_date: args.due_date,
      });
      const md = [
        `✅ Factura creada:`,
        invoiceLine(i),
        ...detailLines([
          ["Emisión", i.issue_date],
          ["Vencimiento", i.due_date],
          ["Descripción", i.description],
        ]),
      ].join("\n");
      return respond(args.response_format, md, { invoice: rowToInvoice(i) });
    }
  );

  tool(
    server,
    "om_update_invoice",
    {
      title: "Actualizar factura",
      description: `Actualiza una factura. Solo cambia lo entregado. Cuando 'status' pasa a 'paid', se registra paid_date automáticamente (si no se entrega uno). Útil para marcar como pagada, enviada, o vencida.

Args:
  - invoice_id (number, requerido).
  - amount (number, opcional), currency (enum, opcional).
  - number, description (string, opcional).
  - status (enum, opcional).
  - issue_date, due_date, paid_date (YYYY-MM-DD, opcional).

Returns (JSON): { invoice: { ... } }`,
      inputSchema: {
        invoice_id: idField("factura"),
        amount: z.number().nonnegative().optional(),
        currency: currency.optional(),
        number: z.string().max(60).optional(),
        description: z.string().max(1000).optional(),
        status: invoiceStatus.optional(),
        issue_date: dateStr.optional(),
        due_date: dateStr.optional(),
        paid_date: dateStr.optional(),
        response_format: responseFormat,
      },
      annotations: UPDATE,
    },
    async ({ invoice_id, response_format, ...fields }) => {
      try {
        const patch: Record<string, string | number | null | undefined> = { ...fields };
        if (fields.status === "paid" && fields.paid_date === undefined) {
          patch.paid_date = new Date().toISOString().slice(0, 10);
        }
        const i = updateRow("invoices", invoice_id, patch);
        if (!i) return fail(`Error: no existe una factura con id ${invoice_id}.`);
        return respond(response_format, `✅ Factura actualizada:\n${invoiceLine(i)}`, { invoice: rowToInvoice(i) });
      } catch (e) {
        return fail(`Error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  );
}
