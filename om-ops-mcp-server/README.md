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
| `META_ACCESS_TOKEN` | — | Token de la Marketing API de Meta (habilita las herramientas `om_meta_*`). |
| `META_API_VERSION` | `v21.0` | Versión de la Graph API. |
| `META_ALLOW_WRITES` | `true` | Si es `false`, las herramientas que crean/modifican campañas reales en Meta se rechazan. |
| `META_APP_ID` / `META_APP_SECRET` | — | Opcionales; permiten inspeccionar los scopes del token en `om_meta_check_connection`. |

## Integración con Meta (Facebook / Instagram Ads)

El servidor habla directamente con la **Marketing API** de Meta vía Graph API
(usa `fetch` nativo, sin SDK). Define `META_ACCESS_TOKEN` y reinicia; verifica
con `om_meta_check_connection`.

### Permisos (scopes)

Para el **máximo de permisos** —lectura de insights y gestión completa de
campañas— el token debe incluir:

```
ads_read, ads_management, business_management, read_insights, leads_retrieval,
pages_show_list, pages_read_engagement, pages_manage_ads, pages_manage_metadata,
instagram_basic, instagram_manage_insights, catalog_management
```

Recomendado: usar un **System User token** de Meta Business (tokens de larga
duración) en vez de un token de usuario. Las herramientas de solo lectura
funcionan con un token que tenga únicamente `ads_read` + `read_insights`.

### ⚠️ Seguridad

Las herramientas `om_meta_update_campaign` y `om_meta_create_campaign` **operan
sobre campañas publicitarias reales** y afectan entrega y gasto. Están anotadas
como destructivas para que el cliente MCP pida confirmación. Recomendaciones:
- Deja `META_ALLOW_WRITES=false` en entornos donde solo necesitas reportería.
- Las campañas creadas nacen en estado `PAUSED` para evitar gasto accidental.
- Guarda el token como secreto (nunca en el repo); rótalo periódicamente.

### Alternativa: conector Meta Ads de Claude

Si usas Claude.ai, existe además un conector **Meta Ads** que puedes autorizar
desde la configuración de conectores. Este MCP es complementario: integra Meta
con el resto de las operaciones (clientes, facturación, tareas) en una sola base.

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

### Meta Ads (requiere `META_ACCESS_TOKEN`)
- `om_meta_check_connection` — diagnostica token, usuario/negocio, cuentas accesibles y scopes.
- `om_meta_list_ad_accounts` — lista cuentas publicitarias accesibles.
- `om_meta_list_campaigns` — lista campañas reales de una cuenta (filtro por estado efectivo).
- `om_meta_get_insights` — métricas de una cuenta/campaña/adset/ad (inversión, CTR, CPC, leads, conversiones) por preset o rango de fechas.
- `om_meta_update_campaign` — ⚠️ pausa/activa o ajusta presupuesto de una campaña real.
- `om_meta_create_campaign` — ⚠️ crea una campaña real (nace en `PAUSED`).
- `om_meta_sync_campaign` — trae una campaña de Meta al OM Ops local y registra sus métricas del período (para reportes y panorama).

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
