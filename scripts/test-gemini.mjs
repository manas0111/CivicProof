import { extractRulebookFromPolicy, extractCitizenClaims } from "../lib/gemini.mjs";

const samplePolicy = `
Government of Maharashtra - Social Welfare Department
Scheme: MAHA_SCHOLAR_2026 (Post-Matric Merit & Means Scholarship)
Eligibility:
1. Applicant must be a domicile of Maharashtra (hard requirement).
2. Annual family income must be <= 250000 INR (hard requirement).
3. Applicant age must be >= 18 (hard requirement).
4. Possession of a valid Ration Card is preferred for fast-track verification (soft requirement).
`;

const sampleDocument = `
Income & Domicile Certificate
Name: Aarav Patil
Age: 20
State of Domicile: Maharashtra
Annual Family Income: Rs. 1,80,000
Ration Card: Yes, verified
`;

console.log("1. Extracting rulebook from policy...");
const rulebook = await extractRulebookFromPolicy(samplePolicy);
console.log(JSON.stringify(rulebook, null, 2));

console.log("\n2. Extracting citizen claims from document...");
const claims = await extractCitizenClaims(sampleDocument);
console.log(JSON.stringify(claims, null, 2));