#!/usr/bin/env node
/**
 * OM Ops MCP Server.
 *
 * Herramientas para gestionar las operaciones de Octopus Media: clientes,
 * proyectos/servicios, tareas y entregables, campañas publicitarias con sus
 * métricas, y facturación. Los datos se persisten en SQLite local
 * (node:sqlite), sin dependencias nativas.
 *
 * Transporte por defecto: stdio (local). Con TRANSPORT=http levanta un
 * servidor Streamable HTTP en PORT (default 3000).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from "express";
import { getDb, defaultDbPath } from "./db.js";
import { registerClientTools } from "./tools/clients.js";
import { registerProjectTools } from "./tools/projects.js";
import { registerTaskTools } from "./tools/tasks.js";
import { registerCampaignTools } from "./tools/campaigns.js";
import { registerInvoiceTools } from "./tools/invoices.js";
import { registerDashboardTools } from "./tools/dashboard.js";
import { registerMetaTools } from "./tools/meta.js";

function buildServer(): McpServer {
  const server = new McpServer({
    name: "om-ops-mcp-server",
    version: "1.0.0",
  });
  registerClientTools(server);
  registerProjectTools(server);
  registerTaskTools(server);
  registerCampaignTools(server);
  registerInvoiceTools(server);
  registerDashboardTools(server);
  registerMetaTools(server);
  return server;
}

async function runStdio(): Promise<void> {
  getDb(); // initialize schema up front so errors surface at startup
  const server = buildServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`OM Ops MCP server (stdio) — DB: ${defaultDbPath()}`);
}

async function runHttp(): Promise<void> {
  getDb();
  const app = express();
  app.use(express.json());

  app.post("/mcp", async (req, res) => {
    // Stateless: new server + transport per request avoids request-id collisions.
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  const port = parseInt(process.env.PORT || "3000", 10);
  // Bind to loopback by default for safety; override with HOST if needed.
  const host = process.env.HOST || "127.0.0.1";
  app.listen(port, host, () => {
    console.error(`OM Ops MCP server (http) on http://${host}:${port}/mcp — DB: ${defaultDbPath()}`);
  });
}

const transport = process.env.TRANSPORT || "stdio";
const main = transport === "http" ? runHttp : runStdio;
main().catch((error) => {
  console.error("Fatal server error:", error);
  process.exit(1);
});
