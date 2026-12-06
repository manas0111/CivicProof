import { evaluateApplication } from "../lib/evaluator.mjs";

const sampleRulebook = {
  scheme_code: "MAHA_SCHOLAR_2026",
  title: "Post-Matric Merit & Means Scholarship",
  department: "Social Welfare Department",
  rules: [
    {
      id: "R1",
      field: "domicile_state",
      operator: "==",
      value: "Maharashtra",
      hard_requirement: true,
      description: "Must be a domicile of Maharashtra",
    },
    {
      id: "R2",
      field: "annual_income",
      operator: "<=",
      value: "250000",
      hard_requirement: true,
      description: "Annual family income <= 250000 INR",
    },
    {
      id: "R3",
      field: "age",
      operator: ">=",
      value: "18",
      hard_requirement: true,
      description: "Applicant age >= 18",
    },
    {
      id: "R4",
      field: "has_ration_card",
      operator: "==",
      value: "true",
      hard_requirement: false,
      description: "Ration card preferred for fast-track",
    },
  ],
};

// Case 1: Should route to FAST_TRACK
const fastTrack = evaluateApplication({
  rulebook: sampleRulebook,
  verifiedClaims: {
    domicile_state: "Maharashtra",
    annual_income: 180000,
    age: 20,
    has_ration_card: true,
  },
  selfDeclaredAnswers: {
    annual_income: 180000,
  },
});

// Case 2: Contradiction -> Should route to EXCEPTION_DESK
const exceptionDesk = evaluateApplication({
  rulebook: sampleRulebook,
  verifiedClaims: {
    domicile_state: "Maharashtra",
    annual_income: 180000,
    age: 20,
    has_ration_card: true,
  },
  selfDeclaredAnswers: {
    annual_income: 120000, // mismatch with verified claim
  },
});

// Case 3: Fails hard requirement -> Should route to INELIGIBLE
const ineligible = evaluateApplication({
  rulebook: sampleRulebook,
  verifiedClaims: {
    domicile_state: "Maharashtra",
    annual_income: 400000, // exceeds 250000
    age: 20,
    has_ration_card: true,
  },
});

console.log("Case 1 (expect FAST_TRACK):", fastTrack.routing_bucket);
console.log("Case 2 (expect EXCEPTION_DESK):", exceptionDesk.routing_bucket, exceptionDesk.contradictions);
console.log("Case 3 (expect INELIGIBLE):", ineligible.routing_bucket);