# OM Ops MCP Server

Servidor MCP (Model Context Protocol) para las operaciones de **Octopus Media**.
Expone herramientas para que un asistente LLM gestione el día a día de la agencia:
clientes, proyectos/servicios, tareas y entregables, campañas publicitarias con
sus métricas, y facturación.

Los datos se guardan en **SQLite local** usando el módulo integrado `node:sqlite`
(Node ≥ 22.5), por lo que **no hay dependencias nativas** que compilar.

## Requisitos

- Node.js **22.5 o superior** (usa `node:sqlite`).

## Instalación

```bash
cd om-ops-mcp-server
npm install
npm run build
```

## Datos de ejemplo (opcional)

```bash
OM_OPS_DB_PATH=./demo.db OM_OPS_SEED_RESET=1 npm run seed
```

## Configuración en un cliente MCP (stdio)

Ejemplo para `claude_desktop_config.json` u otro cliente compatible:

```json
{
  "mcpServers": {
    "om-ops": {
      "command": "node",
      "args": ["/ruta/absoluta/OM/om-ops-mcp-server/dist/index.js"],
      "env": {
        "OM_OPS_DB_PATH": "/ruta/absoluta/OM/om-ops-mcp-server/om-ops.db"
      }
    }
  }
}
```

Si no defines `OM_OPS_DB_PATH`, la base vive en `~/.om-ops/om-ops.db`.

## Modo HTTP (remoto)

```bash
TRANSPORT=http PORT=3000 npm start
# expone POST http://127.0.0.1:3000/mcp
```

Por seguridad el servidor HTTP se enlaza a `127.0.0.1` por defecto (configurable
con `HOST`).

## Variables de entorno

| Variable | Default | Descripción |
|---|---|---|
| `OM_OPS_DB_PATH` | `~/.om-ops/om-ops.db` | Ruta del archivo SQLite (`:memory:` para efímero). |
| `TRANSPORT` | `stdio` | `stdio` o `http`. |
| `PORT` | `3000` | Puerto en modo HTTP. |
| `HOST` | `127.0.0.1` | Interfaz de escucha en modo HTTP. |

## Herramientas

Todas las herramientas aceptan `response_format` (`markdown` por defecto, o `json`).
Las de listado soportan paginación (`limit`, `offset`) y devuelven
`total`/`has_more`/`next_offset`.

### Clientes
- `om_list_clients` — lista/busca clientes (filtros: `query`, `status`).
- `om_get_client` — detalle de un cliente + resumen de proyectos, tareas abiertas y facturas impagas.
- `om_create_client` — crea un cliente.
- `om_update_client` — actualiza campos de un cliente.

### Proyectos / servicios
- `om_list_projects` — lista proyectos (filtros: `client_id`, `status`, `service_type`).
- `om_create_project` — crea un proyecto asociado a un cliente.
- `om_update_project` — actualiza un proyecto (ej. marcarlo `completed`).

### Tareas / entregables
- `om_list_tasks` — lista tareas ordenadas por prioridad y vencimiento (filtros: `client_id`, `project_id`, `assignee`, `status`, `priority`, `open_only`, `overdue_only`).
- `om_create_task` — crea una tarea.
- `om_update_task` — actualiza una tarea (al pasar a `done` registra `completed_at`).

### Campañas y métricas
- `om_list_campaigns` — lista campañas (filtros: `client_id`, `platform`, `status`).
- `om_create_campaign` — crea una campaña.
- `om_update_campaign` — actualiza una campaña (estado, presupuesto, etc.).
- `om_record_campaign_metrics` — registra/actualiza (upsert) métricas por período.
- `om_get_campaign_report` — reporte con historial por período y totales (inversión, CTR, CPL, leads).

### Facturación
- `om_list_invoices` — lista facturas (filtros: `client_id`, `status`, `unpaid_only`) con suma de la página.
- `om_create_invoice` — crea una factura.
- `om_update_invoice` — actualiza una factura (al pasar a `paid` registra `paid_date`).

### Panorama
- `om_get_agency_overview` — resumen operativo: clientes por estado, MRR por moneda, proyectos activos, tareas abiertas/vencidas, campañas activas con presupuesto, y cobranza pendiente.

## Modelo de datos

`clients` → `projects` → (`tasks`, `campaigns` → `campaign_metrics`); `invoices`
y `tasks` cuelgan de `clients`. Montos multi-moneda (`CLP`, `UF`, `USD`); los
agregados se agrupan por moneda para no mezclar unidades.

## Desarrollo y pruebas

```bash
npm run dev            # recarga en caliente (tsx watch)
npm run build          # compila a dist/
node scripts/smoke.mjs # prueba de humo end-to-end sobre ./demo.db
```

La prueba de humo (`scripts/smoke.mjs`) levanta el servidor por stdio, lista las
herramientas y ejecuta lecturas, un reporte de campaña, mutaciones y un caso de
error, verificando los resultados contra los datos sembrados.

## Evaluaciones

`evaluation.xml` contiene 10 preguntas realistas con respuestas verificables,
calculadas a partir del seed determinista. Reproduce el estado con el comando de
seed de arriba antes de evaluar.
