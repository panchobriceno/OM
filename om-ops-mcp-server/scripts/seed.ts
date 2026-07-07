/**
 * Seed the OM Ops database with sample agency data for demos / evaluations.
 *
 * Usage:  OM_OPS_DB_PATH=./demo.db npx tsx scripts/seed.ts
 * Set OM_OPS_SEED_RESET=1 to wipe existing rows first.
 */
import { getDb, run, insertRow } from "../src/db.js";

const db = getDb();

if (process.env.OM_OPS_SEED_RESET === "1") {
  for (const t of ["campaign_metrics", "campaigns", "invoices", "tasks", "projects", "clients"]) {
    run(`DELETE FROM ${t}`);
  }
  console.error("Reset: existing rows deleted.");
}

function client(fields: Record<string, string | number | null>): number {
  return Number(insertRow("clients", fields).id);
}
function project(fields: Record<string, string | number | null>): number {
  return Number(insertRow("projects", fields).id);
}

// --- Clients ---
const cardio = client({
  name: "Instituto Cardiovascular Concepción",
  contact_name: "Dra. Paulina Rojas",
  contact_email: "contacto@icardio.cl",
  industry: "Salud",
  status: "active",
  monthly_fee: 1200000,
  currency: "CLP",
  notes: "Foco en captación de pacientes vía Meta Ads.",
});
const dental = client({
  name: "Clínica Dental Sonríe",
  contact_name: "Rodrigo Fuentes",
  contact_email: "rodrigo@sonrie.cl",
  industry: "Salud",
  status: "active",
  monthly_fee: 650000,
  currency: "CLP",
});
const vinos = client({
  name: "Viña Valle Secreto",
  contact_name: "Antonia Prat",
  contact_email: "marketing@vallesecreto.cl",
  industry: "Vinos",
  status: "active",
  monthly_fee: 40,
  currency: "UF",
});
const startup = client({
  name: "Fintech Latam SpA",
  contact_name: "Diego Salas",
  contact_email: "diego@fintechlatam.com",
  industry: "Fintech",
  status: "prospect",
  monthly_fee: 2500,
  currency: "USD",
});
const expausada = client({
  name: "Restobar El Farol",
  contact_name: "Camila Vega",
  contact_email: "camila@elfarol.cl",
  industry: "Gastronomía",
  status: "churned",
  monthly_fee: null,
  currency: "CLP",
  notes: "Terminó contrato en marzo 2026.",
});

// --- Projects ---
const cardioMeta = project({
  client_id: cardio,
  name: "Meta Ads captación pacientes Q3",
  service_type: "meta_ads",
  status: "active",
  start_date: "2026-07-01",
});
project({ client_id: cardio, name: "SEO sitio institucional", service_type: "seo", status: "active", start_date: "2026-05-01" });
const dentalSocial = project({
  client_id: dental,
  name: "Gestión redes sociales",
  service_type: "social_media",
  status: "active",
  start_date: "2026-04-01",
});
const vinosWeb = project({ client_id: vinos, name: "Rediseño ecommerce", service_type: "web", status: "planning", start_date: "2026-08-01" });

// --- Campaigns + metrics ---
const cardioCampaign = Number(
  insertRow("campaigns", {
    client_id: cardio,
    project_id: cardioMeta,
    name: "Cardio - Chequeo Preventivo",
    platform: "meta",
    objective: "Leads",
    budget_monthly: 800000,
    currency: "CLP",
    status: "active",
    start_date: "2026-07-01",
  }).id
);
const metricsUpsert = (campaign_id: number, period: string, spend: number, impressions: number, clicks: number, leads: number, conversions: number) =>
  run(
    `INSERT INTO campaign_metrics (campaign_id, period, spend, impressions, clicks, leads, conversions)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(campaign_id, period) DO UPDATE SET spend=excluded.spend, impressions=excluded.impressions,
       clicks=excluded.clicks, leads=excluded.leads, conversions=excluded.conversions`,
    [campaign_id, period, spend, impressions, clicks, leads, conversions]
  );
metricsUpsert(cardioCampaign, "2026-05", 780000, 210000, 3900, 142, 21);
metricsUpsert(cardioCampaign, "2026-06", 810000, 235000, 4600, 168, 27);

const dentalCampaign = Number(
  insertRow("campaigns", {
    client_id: dental,
    project_id: dentalSocial,
    name: "Dental - Blanqueamiento Invierno",
    platform: "meta",
    objective: "Mensajes",
    budget_monthly: 350000,
    currency: "CLP",
    status: "active",
    start_date: "2026-06-01",
  }).id
);
metricsUpsert(dentalCampaign, "2026-06", 340000, 98000, 2100, 74, 12);

// --- Tasks ---
insertRow("tasks", { client_id: cardio, project_id: cardioMeta, title: "Diseñar 3 creativos nuevos para julio", assignee: "Valentina", status: "in_progress", priority: "high", due_date: "2026-07-10" });
insertRow("tasks", { client_id: cardio, project_id: cardioMeta, title: "Reporte mensual junio", assignee: "Francisco", status: "todo", priority: "urgent", due_date: "2026-07-05" });
insertRow("tasks", { client_id: dental, project_id: dentalSocial, title: "Calendario de contenido julio", assignee: "Valentina", status: "done", priority: "medium", due_date: "2026-06-28", completed_at: "2026-06-27" });
insertRow("tasks", { client_id: dental, title: "Cotizar pauta TikTok", assignee: "Francisco", status: "blocked", priority: "medium", due_date: "2026-07-15" });
insertRow("tasks", { client_id: vinos, project_id: vinosWeb, title: "Wireframes home ecommerce", assignee: "Matías", status: "todo", priority: "high", due_date: "2026-08-05" });

// --- Invoices ---
insertRow("invoices", { client_id: cardio, number: "F-1042", amount: 1200000, currency: "CLP", status: "paid", issue_date: "2026-06-01", due_date: "2026-06-15", paid_date: "2026-06-12", description: "Fee mensual junio" });
insertRow("invoices", { client_id: cardio, number: "F-1071", amount: 1200000, currency: "CLP", status: "sent", issue_date: "2026-07-01", due_date: "2026-07-15", description: "Fee mensual julio" });
insertRow("invoices", { client_id: dental, number: "F-1058", amount: 650000, currency: "CLP", status: "overdue", issue_date: "2026-06-01", due_date: "2026-06-20", description: "Fee mensual junio" });
insertRow("invoices", { client_id: vinos, number: "F-1072", amount: 40, currency: "UF", status: "sent", issue_date: "2026-07-01", due_date: "2026-07-20", description: "Fee mensual julio" });

console.error("Seed completo.");
console.error(`Clientes: ${db.prepare("SELECT COUNT(*) n FROM clients").get().n}`);
console.error(`Proyectos: ${db.prepare("SELECT COUNT(*) n FROM projects").get().n}`);
console.error(`Campañas: ${db.prepare("SELECT COUNT(*) n FROM campaigns").get().n}`);
console.error(`Tareas: ${db.prepare("SELECT COUNT(*) n FROM tasks").get().n}`);
console.error(`Facturas: ${db.prepare("SELECT COUNT(*) n FROM invoices").get().n}`);
