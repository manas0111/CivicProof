import { createHash, randomUUID } from "node:crypto";
import { appendAuditEvent, pool } from "../lib/audit.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

try {
  const citizenRes = await pool.query(
    `
    INSERT INTO citizens (full_name, phone_hash, holder_jwk)
    VALUES ($1, $2, $3::jsonb)
    RETURNING id
    `,
    [
      "Test Citizen",
      sha256(`phone-${randomUUID()}`),
      JSON.stringify({ kty: "EC", crv: "P-256", x: "test-x", y: "test-y" }),
    ]
  );
  const citizenId = citizenRes.rows[0].id;

  const rulebookSha = sha256(`rulebook-${randomUUID()}`);
  const rulebookRes = await pool.query(
    `
    INSERT INTO policy_rulebooks (
      scheme_code,
      version,
      title,
      department,
      source_pdf_sha256,
      compiled_json,
      rulebook_sha256,
      status
    )
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
    RETURNING id
    `,
    [
      `SCHEME_${Date.now()}`,
      1,
      "Test Eligibility Rulebook",
      "Social Welfare",
      sha256("sample-pdf"),
      JSON.stringify({ rules: [] }),
      rulebookSha,
      "PUBLISHED",
    ]
  );
  const rulebookId = rulebookRes.rows[0].id;

  const appRes = await pool.query(
    `
    INSERT INTO applications (
      citizen_id,
      rulebook_id,
      presented_sd_jwts,
      evaluation_trace,
      routing_bucket
    )
    VALUES ($1::uuid, $2::uuid, $3::jsonb, $4::jsonb, $5)
    RETURNING id
    `,
    [
      citizenId,
      rulebookId,
      JSON.stringify([]),
      JSON.stringify({ steps: [] }),
      "FAST_TRACK",
    ]
  );
  const applicationId = appRes.rows[0].id;

  const first = await appendAuditEvent({
    applicationId,
    eventType: "AUDIT_INIT",
    rulebookSha256: rulebookSha,
    deterministicVerdict: { step: 1, status: "initialized" },
  });

  const second = await appendAuditEvent({
    applicationId,
    eventType: "AUDIT_CHAIN_CHECK",
    rulebookSha256: rulebookSha,
    disclosedClaimHashes: [sha256("claim-1")],
    deterministicVerdict: { step: 2, eligible: true },
  });

  console.log("First event:", {
    seq_id: first.seq_id,
    prev_event_hash: first.prev_event_hash,
    event_hash: first.event_hash,
  });

  console.log("Second event:", {
    seq_id: second.seq_id,
    prev_event_hash: second.prev_event_hash,
    event_hash: second.event_hash,
  });

  console.log("Chain matches:", second.prev_event_hash === first.event_hash);
} finally {
  await pool.end();
}