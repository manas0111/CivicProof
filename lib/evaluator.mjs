function normalizeValue(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === "boolean" || typeof val === "number") return val;

  const str = String(val).trim();
  if (str.toLowerCase() === "true") return true;
  if (str.toLowerCase() === "false") return false;

  const num = Number(str.replace(/,/g, ""));
  if (!Number.isNaN(num) && str !== "") return num;

  return str.toLowerCase();
}

function compareValues(actual, operator, expectedRaw) {
  const left = normalizeValue(actual);

  if (operator === "in") {
    const list = Array.isArray(expectedRaw)
      ? expectedRaw.map(normalizeValue)
      : String(expectedRaw)
          .split(",")
          .map((item) => normalizeValue(item));
    return list.includes(left);
  }

  const right = normalizeValue(expectedRaw);

  switch (operator) {
    case "==":
      return left === right;
    case "!=":
      return left !== right;
    case "<=":
      return typeof left === "number" && typeof right === "number" && left <= right;
    case ">=":
      return typeof left === "number" && typeof right === "number" && left >= right;
    case "<":
      return typeof left === "number" && typeof right === "number" && left < right;
    case ">":
      return typeof left === "number" && typeof right === "number" && left > right;
    default:
      throw new Error(`Unsupported operator: ${operator}`);
  }
}

/**
 * Finds mismatches between verified document/SD-JWT claims and self-declared answers.
 */
export function detectContradictions(verifiedClaims = {}, selfDeclaredAnswers = {}) {
  const contradictions = [];

  for (const [field, declaredVal] of Object.entries(selfDeclaredAnswers)) {
    if (declaredVal === null || declaredVal === undefined) continue;
    const verifiedVal = verifiedClaims[field];
    if (verifiedVal === null || verifiedVal === undefined) continue;

    if (normalizeValue(verifiedVal) !== normalizeValue(declaredVal)) {
      contradictions.push({
        field,
        verified_value: verifiedVal,
        declared_value: declaredVal,
      });
    }
  }

  return contradictions;
}

/**
 * Deterministically evaluates citizen claims against a compiled policy rulebook.
 */
export function evaluateApplication({
  rulebook,
  verifiedClaims = {},
  selfDeclaredAnswers = {},
}) {
  const contradictions = detectContradictions(verifiedClaims, selfDeclaredAnswers);
  const evaluationTrace = [];

  let hardFail = false;
  let needsReview = contradictions.length > 0;

  for (const rule of rulebook.rules ?? []) {
    const actual = verifiedClaims[rule.field];

    if (actual === null || actual === undefined) {
      evaluationTrace.push({
        rule_id: rule.id,
        field: rule.field,
        operator: rule.operator,
        expected: rule.value,
        actual: null,
        hard_requirement: rule.hard_requirement,
        status: "MISSING",
      });
      needsReview = true;
      continue;
    }

    const passed = compareValues(actual, rule.operator, rule.value);

    evaluationTrace.push({
      rule_id: rule.id,
      field: rule.field,
      operator: rule.operator,
      expected: rule.value,
      actual,
      hard_requirement: rule.hard_requirement,
      status: passed ? "PASS" : "FAIL",
    });

    if (!passed) {
      if (rule.hard_requirement) {
        hardFail = true;
      } else {
        needsReview = true;
      }
    }
  }

  let routingBucket = "FAST_TRACK";
  if (hardFail) {
    routingBucket = "INELIGIBLE";
  } else if (needsReview) {
    routingBucket = "EXCEPTION_DESK";
  }

  return {
    eligible: !hardFail && routingBucket === "FAST_TRACK",
    routing_bucket: routingBucket,
    contradictions,
    evaluation_trace: evaluationTrace,
  };
}