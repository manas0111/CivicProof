import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

function computeEventHash({
  prevEventHash,
  applicationId,
  eventType,
  rulebookSha256,
  disclosedClaimHashes,
  deterministicVerdict,
  actorId,
  createdAtIso,
}) {
  const canonical = JSON.stringify({
    prevEventHash,
    applicationId,
    eventType,
    rulebookSha256,
    disclosedClaimHashes,
    deterministicVerdict,
    actorId,
    createdAtIso,
  });

  return createHash("sha256").update(canonical).digest("hex");
}

export async function appendAuditEvent({
  applicationId = randomUUID(),
  eventType,
  rulebookSha256 = "0".repeat(64),
  disclosedClaimHashes = [],
  deterministicVerdict = {},
  actorId = "civicproof-backend",
}) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const latest = await client.query(`
      SELECT event_hash
      FROM audit_events
      ORDER BY seq_id DESC
      LIMIT 1
      FOR UPDATE
    `);

    const prevEventHash = latest.rows[0]?.event_hash ?? "GENESIS";
    const createdAtIso = new Date().toISOString();
    const eventHash = computeEventHash({
      prevEventHash,
      applicationId,
      eventType,
      rulebookSha256,
      disclosedClaimHashes,
      deterministicVerdict,
      actorId,
      createdAtIso,
    });

    const insertRes = await client.query(
      `
      INSERT INTO audit_events (
        application_id,
        event_type,
        rulebook_sha256,
        disclosed_claim_hashes,
        deterministic_verdict,
        actor_id,
        prev_event_hash,
        event_hash,
        created_at
      )
      VALUES ($1::uuid, $2, $3, $4::text[], $5::jsonb, $6, $7, $8, $9::timestamptz)
      RETURNING *
      `,
      [
        applicationId,
        eventType,
        rulebookSha256,
        disclosedClaimHashes,
        JSON.stringify(deterministicVerdict),
        actorId,
        prevEventHash,
        eventHash,
        createdAtIso,
      ]
    );

    await client.query("COMMIT");
    return insertRes.rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}