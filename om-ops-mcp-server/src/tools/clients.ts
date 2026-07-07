/** Client management tools for OM Ops. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { all, findById, insertRow, one, pagedQuery, updateRow, type Row } from "../db.js";
import {
  ResponseFormat,
  detailLines,
  fail,
  money,
  paginate,
  respond,
} from "../format.js";
import {
  clientStatus,
  currency,
  idField,
  limit,
  offset,
  responseFormat,
} from "../schemas.js";
import { READ, CREATE, UPDATE, tool } from "./register.js";

function clientLine(c: Row): string {
  const fee = c.monthly_fee != null ? ` — ${money(Number(c.monthly_fee), c.currency as string)}/mes` : "";
  return `## ${c.name} (#${c.id}) — ${c.status}${fee}`;
}

function clientDetail(c: Row): string {
  const lines = [clientLine(c)];
  lines.push(
    ...detailLines([
      ["Contacto", c.contact_name],
      ["Email", c.contact_email],
      ["Industria", c.industry],
      ["Fee mensual", c.monthly_fee != null ? money(Number(c.monthly_fee), c.currency as string) : null],
      ["Notas", c.notes],
      ["Creado", c.created_at],
    ])
  );
  return lines.join("\n");
}

export function registerClientTools(server: McpServer): void {
  tool(
    server,
    "om_list_clients",
    {
      title: "Listar clientes",
      description: `Lista los clientes de la agencia con filtros opcionales por estado o búsqueda de texto.

Args:
  - query (string, opcional): busca coincidencias parciales en nombre, contacto o email.
  - status ('prospect'|'active'|'paused'|'churned', opcional): filtra por estado.
  - limit (number): máximo de resultados 1-100 (default 20).
  - offset (number): resultados a saltar para paginar (default 0).
  - response_format ('markdown'|'json'): formato de salida (default markdown).

Returns (JSON): { total, count, offset, items: [{ id, name, contact_name, contact_email, industry, status, monthly_fee, currency }], has_more, next_offset? }

Ejemplos:
  - "muéstrame los clientes activos" -> status='active'
  - "busca al cliente cardiovascular" -> query='cardiovascular'`,
      inputSchema: {
        query: z.string().max(200).optional().describe("Texto a buscar en nombre/contacto/email."),
        status: clientStatus.optional().describe("Filtra por estado del cliente."),
        limit,
        offset,
        response_format: responseFormat,
      },
      annotations: READ,
    },
    async ({ query, status, limit, offset, response_format }) => {
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (status) {
        where.push("status = ?");
        params.push(status);
      }
      if (query) {
        where.push("(name LIKE ? OR contact_name LIKE ? OR contact_email LIKE ?)");
        const like = `%${query}%`;
        params.push(like, like, like);
      }
      const { total, rows } = pagedQuery("clients", where, params, "name COLLATE NOCASE ASC", limit, offset);
      const structured = paginate(rows.map(rowToClient), total, offset);
      const md = [
        `# Clientes (${total})`,
        query || status ? `Filtro: ${[status, query].filter(Boolean).join(", ")}` : "",
        "",
        ...(rows.length ? rows.map(clientLine) : ["_Sin resultados._"]),
      ]
        .filter((l) => l !== "")
        .join("\n");
      return respond(response_format, md, structured);
    }
  );

  tool(
    server,
    "om_get_client",
    {
      title: "Ver cliente",
      description: `Obtiene el detalle completo de un cliente, incluyendo un resumen de sus proyectos, tareas abiertas y facturas impagas.

Args:
  - client_id (number): id del cliente.
  - response_format ('markdown'|'json'): formato de salida (default markdown).

Returns (JSON): { client, projects_count, open_tasks_count, unpaid_invoices_total, ... }`,
      inputSchema: {
        client_id: idField("cliente"),
        response_format: responseFormat,
      },
      annotations: READ,
    },
    async ({ client_id, response_format }) => {
      const c = findById("clients", client_id);
      if (!c) return fail(`Error: no existe un cliente con id ${client_id}. Usa om_list_clients para ver ids válidos.`);
      const projects = all("SELECT id, name, status, service_type FROM projects WHERE client_id = ? ORDER BY id", [client_id]);
      const openTasks = one(
        "SELECT COUNT(*) AS n FROM tasks WHERE client_id = ? AND status IN ('todo','in_progress','blocked')",
        [client_id]
      );
      const unpaid = one(
        "SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS n FROM invoices WHERE client_id = ? AND status IN ('sent','overdue')",
        [client_id]
      );
      const structured = {
        client: rowToClient(c),
        projects: projects.map((p) => ({ id: Number(p.id), name: p.name, status: p.status, service_type: p.service_type })),
        open_tasks_count: Number(openTasks?.n ?? 0),
        unpaid_invoices_count: Number(unpaid?.n ?? 0),
        unpaid_invoices_total: Number(unpaid?.total ?? 0),
      };
      const md = [
        clientDetail(c),
        "",
        `### Proyectos (${projects.length})`,
        ...(projects.length
          ? projects.map((p) => `- ${p.name} (#${p.id}) — ${p.service_type}, ${p.status}`)
          : ["_Sin proyectos._"]),
        "",
        `### Tareas abiertas: ${structured.open_tasks_count}`,
        `### Facturas impagas: ${structured.unpaid_invoices_count} (${money(structured.unpaid_invoices_total, c.currency as string)})`,
      ].join("\n");
      return respond(response_format, md, structured);
    }
  );

  tool(
    server,
    "om_create_client",
    {
      title: "Crear cliente",
      description: `Crea un nuevo cliente en OM Ops.

Args:
  - name (string, requerido): nombre del cliente/empresa.
  - contact_name, contact_email, industry, notes (string, opcional).
  - status ('prospect'|'active'|'paused'|'churned', default 'active').
  - monthly_fee (number, opcional): fee mensual recurrente.
  - currency ('CLP'|'UF'|'USD', default 'CLP').

Returns (JSON): { client: { id, name, ... } }`,
      inputSchema: {
        name: z.string().min(1).max(200).describe("Nombre del cliente o empresa."),
        contact_name: z.string().max(200).optional(),
        contact_email: z.string().email("Email inválido.").optional(),
        industry: z.string().max(120).optional(),
        status: clientStatus.default("active"),
        monthly_fee: z.number().nonnegative().optional().describe("Fee mensual recurrente."),
        currency: currency.default("CLP"),
        notes: z.string().max(2000).optional(),
        response_format: responseFormat,
      },
      annotations: CREATE,
    },
    async (args) => {
      const c = insertRow("clients", {
        name: args.name,
        contact_name: args.contact_name,
        contact_email: args.contact_email,
        industry: args.industry,
        status: args.status,
        monthly_fee: args.monthly_fee,
        currency: args.currency,
        notes: args.notes,
      });
      return respond(args.response_format, `✅ Cliente creado:\n\n${clientDetail(c)}`, { client: rowToClient(c) });
    }
  );

  tool(
    server,
    "om_update_client",
    {
      title: "Actualizar cliente",
      description: `Actualiza campos de un cliente existente. Solo se modifican los campos entregados.

Args:
  - client_id (number, requerido).
  - name, contact_name, contact_email, industry, notes (string, opcional).
  - status ('prospect'|'active'|'paused'|'churned', opcional).
  - monthly_fee (number, opcional), currency ('CLP'|'UF'|'USD', opcional).

Returns (JSON): { client: { ... } }`,
      inputSchema: {
        client_id: idField("cliente"),
        name: z.string().min(1).max(200).optional(),
        contact_name: z.string().max(200).optional(),
        contact_email: z.string().email("Email inválido.").optional(),
        industry: z.string().max(120).optional(),
        status: clientStatus.optional(),
        monthly_fee: z.number().nonnegative().optional(),
        currency: currency.optional(),
        notes: z.string().max(2000).optional(),
        response_format: responseFormat,
      },
      annotations: UPDATE,
    },
    async ({ client_id, response_format, ...fields }) => {
      try {
        const c = updateRow("clients", client_id, fields);
        if (!c) return fail(`Error: no existe un cliente con id ${client_id}.`);
        return respond(response_format, `✅ Cliente actualizado:\n\n${clientDetail(c)}`, { client: rowToClient(c) });
      } catch (e) {
        return fail(`Error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  );
}

function rowToClient(c: Row) {
  return {
    id: Number(c.id),
    name: c.name as string,
    contact_name: c.contact_name as string | null,
    contact_email: c.contact_email as string | null,
    industry: c.industry as string | null,
    status: c.status as string,
    monthly_fee: c.monthly_fee != null ? Number(c.monthly_fee) : null,
    currency: c.currency as string,
    notes: c.notes as string | null,
    created_at: c.created_at as string,
    updated_at: c.updated_at as string,
  };
}
