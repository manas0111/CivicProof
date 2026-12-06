import { createHash } from "node:crypto";
import { appendAuditEvent, pool } from "./audit.mjs";
import { extractCitizenClaims, extractRulebookFromPolicy } from "./gemini.mjs";
import { evaluateApplication } from "./evaluator.mjs";
import { extractClaimsFromSdJwts } from "./sdjwt.mjs";

const sha256 = (value) =>
  createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex");

/**
 * Compiles raw policy text with Gemini and stores it as a PUBLISHED rulebook.
 */
export async function compileAndPublishRulebook({
  policyText,
  version = 1,
  publishedBy = "civicproof-admin",
}) {
  const compiled = await extractRulebookFromPolicy(policyText);
  const sourcePdfSha256 = sha256(policyText);
  const rulebookSha256 = sha256(compiled);

  const res = await pool.query(
    `
    INSERT INTO policy_rulebooks (
      scheme_code,
      version,
      title,
      department,
      source_pdf_sha256,
      compiled_json,
      rulebook_sha256,
      status,
      published_by,
      published_at
    )
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'PUBLISHED', $8, now())
    RETURNING *
    `,
    [
      compiled.scheme_code,
      version,
      compiled.title,
      compiled.department,
      sourcePdfSha256,
      JSON.stringify(compiled),
      rulebookSha256,
      publishedBy,
    ]
  );

  return res.rows[0];
}

/**
 * Extracts claims from SD-JWTs and/or citizen document text, evaluates against the rulebook,
 * saves the application, and appends a hash-chained audit event.
 */
export async function submitApplication({
  citizenId,
  rulebookId,
  documentText,
  selfDeclaredAnswers = {},
  presentedSdJwts = [],
  actorId = "civicproof-evaluator",
}) {
  const rbRes = await pool.query(
    `SELECT id, compiled_json, rulebook_sha256 FROM policy_rulebooks WHERE id = $1::uuid`,
    [rulebookId]
  );
  if (rbRes.rowCount === 0) {
    throw new Error(`Rulebook not found: ${rulebookId}`);
  }
  const rulebookRow = rbRes.rows[0];

  const citizenRes = await pool.query(
    `SELECT id, holder_jwk FROM citizens WHERE id = $1::uuid`,
    [citizenId]
  );
  if (citizenRes.rowCount === 0) {
    throw new Error(`Citizen not found: ${citizenId}`);
  }
  const holderJwk = citizenRes.rows[0].holder_jwk;

  const docClaims = documentText ? await extractCitizenClaims(documentText) : {};
  const { claims: sdJwtClaims, verifiedTokens } = extractClaimsFromSdJwts(presentedSdJwts, {
    holderJwk,
  });

  const verifiedClaims = {
    ...docClaims,
    ...sdJwtClaims,
  };

  const verdict = evaluateApplication({
    rulebook: rulebookRow.compiled_json,
    verifiedClaims,
    selfDeclaredAnswers,
  });

  const disclosedClaimHashes = Object.entries(verifiedClaims)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => sha256(`${k}:${v}`));

  const appRes = await pool.query(
    `
    INSERT INTO applications (
      citizen_id,
      rulebook_id,
      presented_sd_jwts,
      self_declared_answers,
      evaluation_trace,
      contradictions,
      routing_bucket,
      decision_status
    )
    VALUES ($1::uuid, $2::uuid, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, 'PENDING')
    RETURNING *
    `,
    [
      citizenId,
      rulebookId,
      JSON.stringify(presentedSdJwts),
      JSON.stringify(selfDeclaredAnswers),
      JSON.stringify(verdict.evaluation_trace),
      JSON.stringify(verdict.contradictions),
      verdict.routing_bucket,
    ]
  );

  const application = appRes.rows[0];

  const auditEvent = await appendAuditEvent({
    applicationId: application.id,
    eventType: "APPLICATION_EVALUATED",
    rulebookSha256: rulebookRow.rulebook_sha256,
    disclosedClaimHashes,
    deterministicVerdict: {
      eligible: verdict.eligible,
      routing_bucket: verdict.routing_bucket,
      contradictions_count: verdict.contradictions.length,
      sd_jwt_tokens_verified: verifiedTokens.length,
    },
    actorId,
  });

  return { application, verifiedClaims, verdict, auditEvent };
}

const ALLOWED_DECISIONS = new Set(["APPROVED", "REJECTED", "RETURNED"]);

/**
 * Records an officer's decision on an application and appends a hash-chained audit event.
 */
export async function decideApplication({
  applicationId,
  decisionStatus,
  officerId,
  officerNotes = null,
}) {
  if (!ALLOWED_DECISIONS.has(decisionStatus)) {
    throw new Error(`Invalid decisionStatus. Must be one of: ${[...ALLOWED_DECISIONS].join(", ")}`);
  }

  const appRes = await pool.query(
    `
    UPDATE applications
    SET decision_status = $1,
        officer_id = $2,
        officer_notes = $3,
        decided_at = now()
    WHERE id = $4::uuid
    RETURNING *
    `,
    [decisionStatus, officerId, officerNotes, applicationId]
  );

  if (appRes.rowCount === 0) {
    throw new Error(`Application not found: ${applicationId}`);
  }

  const application = appRes.rows[0];

  const rbRes = await pool.query(
    `SELECT rulebook_sha256 FROM policy_rulebooks WHERE id = $1::uuid`,
    [application.rulebook_id]
  );

  const auditEvent = await appendAuditEvent({
    applicationId: application.id,
    eventType: `OFFICER_${decisionStatus}`,
    rulebookSha256: rbRes.rows[0].rulebook_sha256,
    disclosedClaimHashes: [],
    deterministicVerdict: {
      decision_status: decisionStatus,
      routing_bucket: application.routing_bucket,
      officer_notes: officerNotes,
    },
    actorId: officerId,
  });

  return { application, auditEvent };
}