/**
 * Unit tests for the Meta service layer, mocking global fetch (no live API).
 * Run: node scripts/meta.test.mjs   (after npm run build)
 */
import {
  metaConfigured,
  metaWritesAllowed,
  metaRequest,
  metaPaginate,
  normalizeInsights,
  normalizeAccountId,
  sumActions,
  MetaError,
} from "../dist/services/meta.js";

let passed = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error("❌ FAIL:", msg);
    process.exit(1);
  }
  passed++;
  console.error("✅", msg);
}

// --- pure helpers ---
assert(normalizeAccountId("123") === "act_123", "normalizeAccountId adds prefix");
assert(normalizeAccountId("act_123") === "act_123", "normalizeAccountId keeps prefix");
assert(sumActions([{ action_type: "lead", value: "3" }, { action_type: "x", value: "9" }], ["lead"]) === 3, "sumActions filters by type");

const n = normalizeInsights({
  spend: "1590000",
  impressions: "235000",
  clicks: "4600",
  ctr: "1.96",
  actions: [
    { action_type: "lead", value: "168" },
    { action_type: "offsite_conversion.fb_pixel_purchase", value: "27" },
  ],
});
assert(n.spend === 1590000 && n.leads === 168 && n.conversions === 27, "normalizeInsights parses spend/leads/conversions");
assert(Math.round(n.cost_per_lead) === 9464, `CPL computed (${n.cost_per_lead})`);

// --- configured / writes flags ---
delete process.env.META_ACCESS_TOKEN;
assert(metaConfigured() === false, "metaConfigured false without token");
process.env.META_ACCESS_TOKEN = "TESTTOKEN";
assert(metaConfigured() === true, "metaConfigured true with token");
process.env.META_ALLOW_WRITES = "false";
assert(metaWritesAllowed() === false, "writes disabled via env");
delete process.env.META_ALLOW_WRITES;
assert(metaWritesAllowed() === true, "writes enabled by default");

// --- mock fetch: capture the URL and return canned JSON ---
let lastUrl = null;
let lastInit = null;
globalThis.fetch = async (url, init) => {
  lastUrl = url.toString();
  lastInit = init;
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ id: "me_1", name: "OM Agency" }),
  };
};
const me = await metaRequest("me", { params: { fields: "id,name" } });
assert(me.id === "me_1", "metaRequest returns parsed JSON");
assert(lastUrl.includes("/v21.0/me"), "GET hits versioned path");
assert(lastUrl.includes("access_token=TESTTOKEN"), "GET includes access_token");
assert(lastUrl.includes("fields=id%2Cname"), "GET encodes params");

// --- POST sends form body, not query token ---
await metaRequest("act_1/campaigns", { method: "POST", body: { name: "X", status: "PAUSED" } });
assert(lastInit.method === "POST", "POST method set");
assert(lastInit.body instanceof URLSearchParams, "POST body is urlencoded");
assert(lastInit.body.get("access_token") === "TESTTOKEN", "POST body carries token");
assert(lastInit.body.get("name") === "X", "POST body carries fields");

// --- error mapping: permission error gets a hint ---
globalThis.fetch = async () => ({
  ok: false,
  status: 400,
  text: async () => JSON.stringify({ error: { message: "No permission", code: 200, type: "OAuthException" } }),
});
try {
  await metaRequest("act_1/campaigns", { method: "POST", body: {} });
  assert(false, "should have thrown on error response");
} catch (e) {
  assert(e instanceof MetaError, "throws MetaError");
  assert(/permiso insuficiente/.test(e.message), "permission error adds scope hint");
}

// --- expired token hint ---
globalThis.fetch = async () => ({
  ok: false,
  status: 400,
  text: async () => JSON.stringify({ error: { message: "Invalid token", code: 190 } }),
});
try {
  await metaRequest("me");
  assert(false, "should throw");
} catch (e) {
  assert(/expirado/.test(e.message), "code 190 adds token hint");
}

// --- pagination follows cursors ---
let call = 0;
globalThis.fetch = async (url) => {
  call++;
  const body =
    call === 1
      ? { data: [{ id: "a" }, { id: "b" }], paging: { cursors: { after: "CUR2" }, next: "http://x" } }
      : { data: [{ id: "c" }], paging: { cursors: {} } };
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
};
const items = await metaPaginate("me/adaccounts", { fields: "id" }, 10);
assert(items.length === 3 && items[2].id === "c", "metaPaginate follows after cursor across pages");

console.error(`\nAll ${passed} Meta unit checks passed.`);
