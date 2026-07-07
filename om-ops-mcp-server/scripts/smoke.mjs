/**
 * Smoke test: spawn the built server over stdio and exercise a few tools
 * against demo.db. Exits non-zero on any failure.
 */
import { spawn } from "node:child_process";

const child = spawn("node", ["--no-warnings", "dist/index.js"], {
  env: { ...process.env, OM_OPS_DB_PATH: "./demo.db" },
  stdio: ["pipe", "pipe", "inherit"],
});

let buf = "";
const pending = new Map();
child.stdout.on("data", (chunk) => {
  buf += chunk.toString();
  let idx;
  while ((idx = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

let nextId = 1;
function send(method, params) {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

function assert(cond, msg) {
  if (!cond) {
    console.error("❌ FAIL:", msg);
    child.kill();
    process.exit(1);
  }
  console.error("✅", msg);
}

const results = [];
try {
  await send("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "smoke", version: "0" },
  });

  const list = await send("tools/list", {});
  const names = list.result.tools.map((t) => t.name).sort();
  assert(names.length >= 26, `tools/list returned ${names.length} tools`);
  const expected = [
    "om_list_clients", "om_get_client", "om_create_client", "om_update_client",
    "om_list_projects", "om_create_project", "om_update_project",
    "om_list_tasks", "om_create_task", "om_update_task",
    "om_list_campaigns", "om_create_campaign", "om_update_campaign",
    "om_record_campaign_metrics", "om_get_campaign_report",
    "om_list_invoices", "om_create_invoice", "om_update_invoice",
    "om_get_agency_overview",
    "om_meta_check_connection", "om_meta_list_ad_accounts", "om_meta_list_campaigns",
    "om_meta_get_insights", "om_meta_update_campaign", "om_meta_create_campaign",
    "om_meta_sync_campaign",
  ];
  for (const e of expected) assert(names.includes(e), `has tool ${e}`);

  const call = (name, args) => send("tools/call", { name, arguments: args });

  const clients = await call("om_list_clients", { status: "active", response_format: "json" });
  const clientsData = clients.result.structuredContent;
  assert(clientsData.total === 3, `3 active clients (got ${clientsData.total})`);

  const overview = await call("om_get_agency_overview", { response_format: "json" });
  const ov = overview.result.structuredContent;
  assert(ov.clients.total === 5, `overview total clients = 5 (got ${ov.clients.total})`);
  assert(ov.mrr_by_currency.CLP === 1850000, `MRR CLP = 1.850.000 (got ${ov.mrr_by_currency.CLP})`);
  assert(ov.tasks.overdue >= 1, `has overdue tasks (got ${ov.tasks.overdue})`);
  assert(ov.invoices.overdue_count === 1, `1 overdue invoice (got ${ov.invoices.overdue_count})`);

  const campaigns = await call("om_list_campaigns", { response_format: "json" });
  const cardioCampaign = campaigns.result.structuredContent.items.find((c) => c.name.startsWith("Cardio"));
  assert(cardioCampaign, "found Cardio campaign in list");
  const report = await call("om_get_campaign_report", { campaign_id: cardioCampaign.id, response_format: "json" });
  const rep = report.result.structuredContent;
  assert(rep.totals.leads === 310, `cardio campaign total leads = 310 (got ${rep.totals.leads})`);

  // Mutations: create a client, then update it, verify round-trip.
  const created = await call("om_create_client", { name: "Smoke Test Co", monthly_fee: 100000, response_format: "json" });
  const newId = created.result.structuredContent.client.id;
  assert(typeof newId === "number", `created client id ${newId}`);
  const updated = await call("om_update_client", { client_id: newId, status: "paused", response_format: "json" });
  assert(updated.result.structuredContent.client.status === "paused", "client updated to paused");

  // Error path: nonexistent id returns isError.
  const err = await call("om_get_client", { client_id: 999999 });
  assert(err.result.isError === true, "get_client on bad id returns isError");

  // Meta without a token: check_connection reports not-configured (not a crash),
  // and a Meta data tool returns an actionable isError.
  const metaConn = await call("om_meta_check_connection", { response_format: "json" });
  assert(metaConn.result.structuredContent.configured === false, "meta check_connection: not configured");
  assert(
    Array.isArray(metaConn.result.structuredContent.required_scopes) &&
      metaConn.result.structuredContent.required_scopes.includes("ads_management"),
    "meta check_connection lists required scopes"
  );
  const metaList = await call("om_meta_list_ad_accounts", {});
  assert(metaList.result.isError === true, "meta list_ad_accounts without token returns isError");

  // Clean up the smoke-created client so demo.db stays stable.
  await call("om_update_client", { client_id: newId, status: "churned", name: "Smoke Test Co (cleanup)" });

  console.error("\nAll smoke checks passed.");
  child.kill();
  process.exit(0);
} catch (e) {
  console.error("Smoke test threw:", e);
  child.kill();
  process.exit(1);
}
