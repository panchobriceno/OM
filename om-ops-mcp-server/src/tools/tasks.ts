/** Task / deliverable management tools for OM Ops. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { all, findById, insertRow, updateRow, type Row } from "../db.js";
import { detailLines, fail, paginate, respond } from "../format.js";
import {
  dateStr,
  idField,
  limit,
  offset,
  responseFormat,
  taskPriority,
  taskStatus,
} from "../schemas.js";
import { OPEN_TASK_STATUSES } from "../constants.js";
import { READ, CREATE, UPDATE, tool } from "./register.js";

const PRIORITY_ICON: Record<string, string> = {
  urgent: "🔴",
  high: "🟠",
  medium: "🟡",
  low: "⚪",
};

function taskLine(t: Row): string {
  const icon = PRIORITY_ICON[t.priority as string] ?? "";
  const due = t.due_date ? ` · vence ${t.due_date}` : "";
  const who = t.assignee ? ` · @${t.assignee}` : "";
  const client = t.client_name ? ` · ${t.client_name}` : "";
  return `${icon} **${t.title}** (#${t.id}) — ${t.status}${who}${client}${due}`;
}

function rowToTask(t: Row) {
  return {
    id: Number(t.id),
    client_id: t.client_id != null ? Number(t.client_id) : null,
    project_id: t.project_id != null ? Number(t.project_id) : null,
    title: t.title as string,
    description: t.description as string | null,
    assignee: t.assignee as string | null,
    status: t.status as string,
    priority: t.priority as string,
    due_date: t.due_date as string | null,
    completed_at: t.completed_at as string | null,
  };
}

export function registerTaskTools(server: McpServer): void {
  tool(
    server,
    "om_list_tasks",
    {
      title: "Listar tareas",
      description: `Lista tareas/entregables con filtros. Por defecto ordena por prioridad y fecha de vencimiento.

Args:
  - client_id, project_id (number, opcional): filtra por cliente o proyecto.
  - assignee (string, opcional): filtra por responsable.
  - status (enum, opcional): 'todo'|'in_progress'|'blocked'|'done'|'cancelled'.
  - priority (enum, opcional): 'low'|'medium'|'high'|'urgent'.
  - open_only (boolean, default false): si true, solo tareas pendientes (todo/in_progress/blocked).
  - overdue_only (boolean, default false): si true, solo tareas vencidas (due_date < hoy y no completadas).
  - limit, offset, response_format.

Returns (JSON): { total, count, offset, items: [{ id, title, status, priority, assignee, due_date, client_id, project_id }], has_more, next_offset? }`,
      inputSchema: {
        client_id: idField("cliente").optional(),
        project_id: idField("proyecto").optional(),
        assignee: z.string().max(120).optional(),
        status: taskStatus.optional(),
        priority: taskPriority.optional(),
        open_only: z.boolean().default(false).describe("Solo tareas pendientes."),
        overdue_only: z.boolean().default(false).describe("Solo tareas vencidas y no completadas."),
        limit,
        offset,
        response_format: responseFormat,
      },
      annotations: READ,
    },
    async (args) => {
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (args.client_id !== undefined) {
        where.push("t.client_id = ?");
        params.push(args.client_id);
      }
      if (args.project_id !== undefined) {
        where.push("t.project_id = ?");
        params.push(args.project_id);
      }
      if (args.assignee) {
        where.push("t.assignee LIKE ?");
        params.push(`%${args.assignee}%`);
      }
      if (args.status) {
        where.push("t.status = ?");
        params.push(args.status);
      }
      if (args.priority) {
        where.push("t.priority = ?");
        params.push(args.priority);
      }
      if (args.open_only) {
        where.push(`t.status IN (${OPEN_TASK_STATUSES.map(() => "?").join(",")})`);
        params.push(...OPEN_TASK_STATUSES);
      }
      if (args.overdue_only) {
        where.push("t.due_date IS NOT NULL AND t.due_date < date('now') AND t.status NOT IN ('done','cancelled')");
      }
      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const total = Number(
        (all(`SELECT COUNT(*) AS n FROM tasks t ${whereSql}`, params)[0]?.n as number) ?? 0
      );
      const rows = all(
        `SELECT t.*, c.name AS client_name FROM tasks t LEFT JOIN clients c ON c.id = t.client_id
         ${whereSql}
         ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                  t.due_date IS NULL, t.due_date ASC, t.id DESC
         LIMIT ? OFFSET ?`,
        [...params, args.limit, args.offset]
      );
      const structured = paginate(rows.map(rowToTask), total, args.offset);
      const md = [`# Tareas (${total})`, "", ...(rows.length ? rows.map(taskLine) : ["_Sin resultados._"])].join("\n");
      return respond(args.response_format, md, structured);
    }
  );

  tool(
    server,
    "om_create_task",
    {
      title: "Crear tarea",
      description: `Crea una tarea/entregable, opcionalmente asociada a un cliente y/o proyecto.

Args:
  - title (string, requerido).
  - client_id, project_id (number, opcional).
  - description, assignee (string, opcional).
  - priority (enum, default 'medium'), status (enum, default 'todo').
  - due_date (YYYY-MM-DD, opcional).

Returns (JSON): { task: { ... } }`,
      inputSchema: {
        title: z.string().min(1).max(300),
        client_id: idField("cliente").optional(),
        project_id: idField("proyecto").optional(),
        description: z.string().max(3000).optional(),
        assignee: z.string().max(120).optional(),
        priority: taskPriority.default("medium"),
        status: taskStatus.default("todo"),
        due_date: dateStr.optional(),
        response_format: responseFormat,
      },
      annotations: CREATE,
    },
    async (args) => {
      if (args.client_id !== undefined && !findById("clients", args.client_id)) {
        return fail(`Error: no existe un cliente con id ${args.client_id}.`);
      }
      if (args.project_id !== undefined && !findById("projects", args.project_id)) {
        return fail(`Error: no existe un proyecto con id ${args.project_id}.`);
      }
      const t = insertRow("tasks", {
        title: args.title,
        client_id: args.client_id,
        project_id: args.project_id,
        description: args.description,
        assignee: args.assignee,
        priority: args.priority,
        status: args.status,
        due_date: args.due_date,
      });
      const md = [`✅ Tarea creada:`, taskLine(t), ...detailLines([["Descripción", t.description]])].join("\n");
      return respond(args.response_format, md, { task: rowToTask(t) });
    }
  );

  tool(
    server,
    "om_update_task",
    {
      title: "Actualizar tarea",
      description: `Actualiza campos de una tarea. Solo cambia lo entregado. Cuando 'status' pasa a 'done', se registra completed_at automáticamente (y se limpia si vuelve a abrirse).

Args:
  - task_id (number, requerido).
  - title, description, assignee (string, opcional).
  - priority, status (enum, opcional).
  - due_date (YYYY-MM-DD, opcional).

Returns (JSON): { task: { ... } }`,
      inputSchema: {
        task_id: idField("tarea"),
        title: z.string().min(1).max(300).optional(),
        description: z.string().max(3000).optional(),
        assignee: z.string().max(120).optional(),
        priority: taskPriority.optional(),
        status: taskStatus.optional(),
        due_date: dateStr.optional(),
        response_format: responseFormat,
      },
      annotations: UPDATE,
    },
    async ({ task_id, response_format, ...fields }) => {
      try {
        const patch: Record<string, string | number | null | undefined> = { ...fields };
        if (fields.status === "done") {
          patch.completed_at = new Date().toISOString().slice(0, 10);
        } else if (fields.status !== undefined) {
          patch.completed_at = null;
        }
        const t = updateRow("tasks", task_id, patch);
        if (!t) return fail(`Error: no existe una tarea con id ${task_id}.`);
        return respond(response_format, `✅ Tarea actualizada:\n${taskLine(t)}`, { task: rowToTask(t) });
      } catch (e) {
        return fail(`Error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  );
}
