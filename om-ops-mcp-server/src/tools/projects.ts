/** Project / service management tools for OM Ops. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { all, findById, insertRow, pagedQuery, updateRow, type Row } from "../db.js";
import { detailLines, fail, paginate, respond } from "../format.js";
import {
  dateStr,
  idField,
  limit,
  offset,
  projectStatus,
  responseFormat,
  serviceType,
} from "../schemas.js";
import { READ, CREATE, UPDATE, tool } from "./register.js";

function projectLine(p: Row): string {
  const client = p.client_name ? ` · ${p.client_name}` : "";
  return `## ${p.name} (#${p.id})${client} — ${p.service_type}, ${p.status}`;
}

function rowToProject(p: Row) {
  return {
    id: Number(p.id),
    client_id: Number(p.client_id),
    name: p.name as string,
    service_type: p.service_type as string,
    status: p.status as string,
    start_date: p.start_date as string | null,
    end_date: p.end_date as string | null,
    notes: p.notes as string | null,
  };
}

export function registerProjectTools(server: McpServer): void {
  tool(
    server,
    "om_list_projects",
    {
      title: "Listar proyectos",
      description: `Lista proyectos/servicios con filtros por cliente, estado o tipo de servicio.

Args:
  - client_id (number, opcional): filtra por cliente.
  - status ('planning'|'active'|'paused'|'completed'|'cancelled', opcional).
  - service_type ('meta_ads'|'google_ads'|'seo'|'social_media'|'web'|'branding'|'email_marketing'|'other', opcional).
  - limit, offset, response_format.

Returns (JSON): { total, count, offset, items: [{ id, client_id, name, service_type, status, start_date, end_date }], has_more, next_offset? }`,
      inputSchema: {
        client_id: idField("cliente").optional(),
        status: projectStatus.optional(),
        service_type: serviceType.optional(),
        limit,
        offset,
        response_format: responseFormat,
      },
      annotations: READ,
    },
    async ({ client_id, status, service_type, limit, offset, response_format }) => {
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (client_id !== undefined) {
        where.push("p.client_id = ?");
        params.push(client_id);
      }
      if (status) {
        where.push("p.status = ?");
        params.push(status);
      }
      if (service_type) {
        where.push("p.service_type = ?");
        params.push(service_type);
      }
      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const total = Number(
        (all(`SELECT COUNT(*) AS n FROM projects p ${whereSql}`, params)[0]?.n as number) ?? 0
      );
      const rows = all(
        `SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id
         ${whereSql} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      const structured = paginate(rows.map(rowToProject), total, offset);
      const md = [`# Proyectos (${total})`, "", ...(rows.length ? rows.map(projectLine) : ["_Sin resultados._"])].join("\n");
      return respond(response_format, md, structured);
    }
  );

  tool(
    server,
    "om_create_project",
    {
      title: "Crear proyecto",
      description: `Crea un proyecto/servicio asociado a un cliente.

Args:
  - client_id (number, requerido): cliente dueño del proyecto.
  - name (string, requerido).
  - service_type (enum, default 'other').
  - status (enum, default 'planning').
  - start_date, end_date (YYYY-MM-DD, opcional).
  - notes (string, opcional).

Returns (JSON): { project: { ... } }`,
      inputSchema: {
        client_id: idField("cliente"),
        name: z.string().min(1).max(200),
        service_type: serviceType.default("other"),
        status: projectStatus.default("planning"),
        start_date: dateStr.optional(),
        end_date: dateStr.optional(),
        notes: z.string().max(2000).optional(),
        response_format: responseFormat,
      },
      annotations: CREATE,
    },
    async (args) => {
      if (!findById("clients", args.client_id)) {
        return fail(`Error: no existe un cliente con id ${args.client_id}. Créalo con om_create_client primero.`);
      }
      const p = insertRow("projects", {
        client_id: args.client_id,
        name: args.name,
        service_type: args.service_type,
        status: args.status,
        start_date: args.start_date,
        end_date: args.end_date,
        notes: args.notes,
      });
      const md = [
        `✅ Proyecto creado:`,
        projectLine(p),
        ...detailLines([
          ["Inicio", p.start_date],
          ["Fin", p.end_date],
          ["Notas", p.notes],
        ]),
      ].join("\n");
      return respond(args.response_format, md, { project: rowToProject(p) });
    }
  );

  tool(
    server,
    "om_update_project",
    {
      title: "Actualizar proyecto",
      description: `Actualiza campos de un proyecto. Solo cambia los campos entregados. Útil para cambiar el estado (ej. marcar 'completed').

Args:
  - project_id (number, requerido).
  - name, notes (string, opcional).
  - service_type, status (enum, opcional).
  - start_date, end_date (YYYY-MM-DD, opcional).

Returns (JSON): { project: { ... } }`,
      inputSchema: {
        project_id: idField("proyecto"),
        name: z.string().min(1).max(200).optional(),
        service_type: serviceType.optional(),
        status: projectStatus.optional(),
        start_date: dateStr.optional(),
        end_date: dateStr.optional(),
        notes: z.string().max(2000).optional(),
        response_format: responseFormat,
      },
      annotations: UPDATE,
    },
    async ({ project_id, response_format, ...fields }) => {
      try {
        const p = updateRow("projects", project_id, fields);
        if (!p) return fail(`Error: no existe un proyecto con id ${project_id}.`);
        return respond(response_format, `✅ Proyecto actualizado:\n${projectLine(p)}`, { project: rowToProject(p) });
      } catch (e) {
        return fail(`Error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  );
}
