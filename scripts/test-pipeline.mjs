import { createHash, randomUUID } from "node:crypto";
import { pool } from "../lib/audit.mjs";
import { compileAndPublishRulebook, submitApplication } from "../lib/pipeline.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const samplePolicy = `
Government of Maharashtra - Social Welfare Department
Scheme: MAHA_SCHOLAR_${Date.now()} (Post-Matric Merit & Means Scholarship)
Eligibility:
1. Applicant must be a domicile of Maharashtra (field: domicile_state, hard requirement).
2. Annual family income must be <= 250000 INR (field: annual_income, hard requirement).
3. Applicant age must be >= 18 (field: age, hard requirement).
4. Possession of a valid Ration Card is preferred (field: has_ration_card, soft requirement).
`;

const sampleDocument = `
Income & Domicile Certificate
Name: Aarav Patil
Age: 20
State of Domicile: Maharashtra
Annual Family Income: Rs. 1,80,000
Ration Card: Yes, verified
`;

try {
  // 1. Create a citizen
  const citizenRes = await pool.query(
    `
    INSERT INTO citizens (full_name, phone_hash, holder_jwk)
    VALUES ($1, $2, $3::jsonb)
    RETURNING id
    `,
    [
      "Aarav Patil",
      sha256(`phone-${randomUUID()}`),
      JSON.stringify({ kty: "EC", crv: "P-256", x: "demo-x", y: "demo-y" }),
    ]
  );
  const citizenId = citizenRes.rows[0].id;

  // 2. Compile & publish rulebook via Gemini
  console.log("1. Compiling and publishing rulebook...");
  const rulebook = await compileAndPublishRulebook({ policyText: samplePolicy });
  console.log("Published rulebook:", { id: rulebook.id, scheme_code: rulebook.scheme_code });

  // 3. Submit & evaluate application
  console.log("\n2. Submitting and evaluating citizen application...");
  const result = await submitApplication({
    citizenId,
    rulebookId: rulebook.id,
    documentText: sampleDocument,
    selfDeclaredAnswers: { annual_income: 180000 },
  });

  console.log("Application ID:", result.application.id);
  console.log("Routing Bucket:", result.verdict.routing_bucket);
  console.log("Audit Event seq_id:", result.auditEvent.seq_id);
  console.log("Audit Event hash:", result.auditEvent.event_hash);
} finally {
  await pool.end();
}