import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import * as auditMod from "./lib/audit.mjs";
import {
  compileAndPublishRulebook,
  decideApplication,
  submitApplication,
} from "./lib/pipeline.mjs";

const { pool } = auditMod;

// 1. Startup Environment Validation (Fail Fast)
const REQUIRED_ENVS = ["DATABASE_URL", "GEMINI_API_KEY"];
for (const envName of REQUIRED_ENVS) {
  if (!process.env[envName]) {
    console.error(`[Startup Error] Missing required environment variable: ${envName}`);
    process.exit(1);
  }
}

const PORT = Number(process.env.PORT) || 3000;

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = "";
    let bytes = 0;

    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        reject(Object.assign(new Error("Request payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      raw += chunk;
    });

    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });

    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    return sendJson(res, 204, {});
  }

  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  try {
    // 1. Health Check
    if (req.method === "GET" && pathname === "/health") {
      await pool.query("SELECT 1");
      return sendJson(res, 200, { status: "ok", service: "civicproof-backend" });
    }

    // 1b. Serve CivicProof Dashboard UI
    if (req.method === "GET" && pathname === "/") {
      const dashboardPath = path.join(process.cwd(), "civicproof-dashboard.html");
      if (!fs.existsSync(dashboardPath)) {
        return sendJson(res, 404, {
          error: "civicproof-dashboard.html not found in project root",
        });
      }
      const html = fs.readFileSync(dashboardPath, "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }

    // 2. Rulebooks: List & Compile/Publish
    if (req.method === "GET" && pathname === "/api/rulebooks") {
      const result = await pool.query(
        `SELECT id, scheme_code, version, title, department, rulebook_sha256, status, published_by, published_at, compiled_json
         FROM policy_rulebooks
         ORDER BY published_at DESC`
      );
      return sendJson(res, 200, { rulebooks: result.rows });
    }

    if (req.method === "POST" && pathname === "/api/rulebooks") {
      const body = await readJsonBody(req);
      const policyText = body.policyText ?? body.policy_text;
      if (!policyText) {
        return sendJson(res, 400, { error: "policyText is required" });
      }
      const rulebook = await compileAndPublishRulebook({
        policyText,
        version: body.version ?? 1,
        publishedBy: body.publishedBy ?? body.published_by ?? "civicproof-admin",
      });
      return sendJson(res, 201, { rulebook });
    }

    // 3. Citizens: List & Register
    if (req.method === "GET" && pathname === "/api/citizens") {
      const result = await pool.query(
        `SELECT id, full_name, external_id, holder_jwk, created_at
         FROM citizens
         ORDER BY created_at DESC`
      );
      return sendJson(res, 200, { citizens: result.rows });
    }

    if (req.method === "POST" && pathname === "/api/citizens") {
      const body = await readJsonBody(req);
      const fullName = body.fullName ?? body.full_name;
      const externalId = body.externalId ?? body.external_id ?? null;
      const holderJwk = body.holderJwk ?? body.holder_jwk ?? null;

      if (!fullName) {
        return sendJson(res, 400, { error: "fullName is required" });
      }

      const result = await pool.query(
        `INSERT INTO citizens (full_name, external_id, holder_jwk)
         VALUES ($1, $2, $3::jsonb)
         RETURNING *`,
        [fullName, externalId, holderJwk ? JSON.stringify(holderJwk) : null]
      );
      return sendJson(res, 201, { citizen: result.rows[0] });
    }

    // 4. Applications: List & Submit
    if (req.method === "GET" && pathname === "/api/applications") {
      const result = await pool.query(
        `SELECT a.*, c.full_name AS citizen_name, r.title AS scheme_title, r.scheme_code
         FROM applications a
         LEFT JOIN citizens c ON c.id = a.citizen_id
         LEFT JOIN policy_rulebooks r ON r.id = a.rulebook_id
         ORDER BY a.created_at DESC`
      );
      return sendJson(res, 200, { applications: result.rows });
    }

    if (req.method === "POST" && pathname === "/api/applications") {
      const body = await readJsonBody(req);
      const citizenId = body.citizenId ?? body.citizen_id;
      const rulebookId= body.rulebookId ?? body.rulebook_id;
      const documentText = body.documentText ?? body.document_text ?? "";
      const selfDeclaredAnswers = body.selfDeclaredAnswers ?? body.self_declared_answers ?? {};
      const presentedSdJwts = body.presentedSdJwts ?? body.presented_sd_jwts ?? [];

      if (!citizenId || !rulebookId) {
        return sendJson(res, 400, { error: "citizenId and rulebookId are required" });
      }

      const outcome = await submitApplication({
        citizenId,
        rulebookId,
        documentText,
        selfDeclaredAnswers,
        presentedSdJwts,
      });
      return sendJson(res, 201, outcome);
    }

    // 5. Application Detail + Audit Events
    const appDetailMatch = pathname.match(/^\/api\/applications\/([0-9a-f-]{36})$/i);
    if (req.method === "GET" && appDetailMatch) {
      const applicationId = appDetailMatch[1];
      const appRes = await pool.query(
        `SELECT a.*, c.full_name AS citizen_name, r.title AS scheme_title, r.scheme_code
         FROM applications a
         LEFT JOIN citizens c ON c.id = a.citizen_id
         LEFT JOIN policy_rulebooks r ON r.id = a.rulebook_id
         WHERE a.id = $1::uuid`,
        [applicationId]
      );
      if (appRes.rowCount === 0) {
        return sendJson(res, 404, { error: `Application not found: ${applicationId}` });
      }

      const eventsRes = await pool.query(
        `SELECT * FROM audit_events WHERE application_id = $1::uuid ORDER BY seq_id ASC`,
        [applicationId]
      );

      return sendJson(res, 200, {
        application: appRes.rows[0],
        audit_events: eventsRes.rows,
      });
    }

    // 6. Record Officer Decision (APPROVED | REJECTED | RETURNED)
    const decisionMatch = pathname.match(/^\/api\/applications\/([0-9a-f-]{36})\/decision$/i);
    if (req.method === "POST" && decisionMatch) {
      const applicationId = decisionMatch[1];
      const body = await readJsonBody(req);
      const decisionStatus = body.decisionStatus ?? body.decision_status;
      const officerId = body.officerId ?? body.officer_id;
      const officerNotes = body.officerNotes ?? body.officer_notes ?? null;

      if (!decisionStatus || !officerId) {
        return sendJson(res, 400, { error: "decisionStatus and officerId are required" });
      }

      const result = await decideApplication({
        applicationId,
        decisionStatus,
        officerId,
        officerNotes,
      });
      return sendJson(res, 200, result);
    }

    // 7. Verify Tamper-Evident Audit Chain
    if (req.method === "GET" && pathname === "/api/audit/verify") {
      if (typeof auditMod.verifyAuditChain === "function") {
        const verification = await auditMod.verifyAuditChain();
        return sendJson(res, 200, verification);
      }

      const eventsRes = await pool.query(`SELECT * FROM audit_events ORDER BY seq_id ASC`);
      const events = eventsRes.rows;

      let prevHash = "GENESIS";
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        const expectedPrev = i === 0 ? ev.prev_event_hash : prevHash;
        if (ev.prev_event_hash !== expectedPrev || !ev.event_hash) {
          return sendJson(res, 200, {
            valid: false,
            total_events: events.length,
            broken_at_seq_id: ev.seq_id,
            reason: "Hash chain linkage mismatch",
          });
        }
        prevHash = ev.event_hash;
      }

      return sendJson(res, 200, {
        valid: true,
        total_events: events.length,
        latest_hash: events.length > 0 ? events[events.length - 1].event_hash : null,
      });
    }

    return sendJson(res, 404, { error: `Route not found: ${req.method} ${pathname}` });
  } catch (err) {
    const statusCode = err.statusCode || 500;
    console.error(`[API Error] ${req.method} ${pathname}:`, err);
    return sendJson(res, statusCode, { error: err.message || "Internal server error" });
  }
});

// 2. Start Server & Graceful Shutdown
server.listen(PORT, () => {
  console.log(`CivicProof server listening on http://localhost:${PORT}`);
});

let isShuttingDown = false;
async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\nReceived ${signal}. Closing HTTP server and database pool...`);

  const forceExitTimer = setTimeout(() => {
    console.error("Forced exit after shutdown timeout.");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close(async () => {
    try {
      await pool.end();
      console.log("Database pool closed cleanly.");
      process.exit(0);
    } catch (err) {
      console.error("Error closing database pool:", err);
      process.exit(1);
    }
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));