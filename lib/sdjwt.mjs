import { createHash, createPublicKey, verify } from "node:crypto";

function base64UrlDecode(segment) {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64");
}

function parseJsonSegment(segment, label) {
  try {
    return JSON.parse(base64UrlDecode(segment).toString("utf8"));
  } catch {
    throw new Error(`Invalid JSON in ${label}`);
  }
}

function sha256Base64Url(input) {
  return createHash("sha256")
    .update(input)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

/**
 * Verifies a compact SD-JWT string in format:
 * `<issuerJwt>~<disclosure1>~<disclosure2>~...`
 *
 * Each disclosure is base64url(JSON.stringify([salt, claimName, claimValue])).
 * If `holderJwk` is provided and the JWT payload contains `cnf.jwk`, checks key binding.
 */
export function verifySdJwt(compactSdJwt, { holderJwk = null, trustedIssuerPublicKey = null } = {}) {
  if (typeof compactSdJwt !== "string" || !compactSdJwt.includes("~")) {
    throw new Error("Invalid SD-JWT format: expected '<jwt>~<disclosure>~...'");
  }

  const parts = compactSdJwt.split("~");
  const jwtPart = parts[0];
  const disclosureParts = parts.slice(1).filter(Boolean);

  const jwtSegments = jwtPart.split(".");
  if (jwtSegments.length !== 3) {
    throw new Error("Invalid JWT structure inside SD-JWT");
  }

  const [headerB64, payloadB64, sigB64] = jwtSegments;
  const header = parseJsonSegment(headerB64, "JWT header");
  const payload = parseJsonSegment(payloadB64, "JWT payload");

  // Optional signature verification if an issuer public key (PEM or JWK) is supplied
  if (trustedIssuerPublicKey) {
    const alg = header.alg;
    const keyObj =
      typeof trustedIssuerPublicKey === "object"
        ? createPublicKey({ key: trustedIssuerPublicKey, format: "jwk" })
        : createPublicKey(trustedIssuerPublicKey);

    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
    const sigBuf = base64UrlDecode(sigB64);

    let verifiedSig = false;
    if (alg === "ES256") {
      verifiedSig = verify("sha256", signingInput, { key: keyObj, dsaEncoding: "ieee-p1363" }, sigBuf);
    } else if (alg === "RS256") {
      verifiedSig = verify("sha256", signingInput, keyObj, sigBuf);
    } else if (alg === "EdDSA") {
      verifiedSig = verify(null, signingInput, keyObj, sigBuf);
    } else {
      throw new Error(`Unsupported or missing JWT alg for signature check: ${alg}`);
    }

    if (!verifiedSig) {
      throw new Error("SD-JWT issuer signature verification failed");
    }
  }

  // Optional holder binding check against citizen's registered holder_jwk
  if (holderJwk && payload?.cnf?.jwk) {
    const presentedThumbprint = sha256Base64Url(JSON.stringify(payload.cnf.jwk));
    const expectedThumbprint = sha256Base64Url(JSON.stringify(holderJwk));
    if (presentedThumbprint !== expectedThumbprint) {
      throw new Error("SD-JWT holder key binding (cnf.jwk) does not match citizen holder_jwk");
    }
  }

  // Collect all `_sd` digests present in payload
  const sdDigests = new Set(Array.isArray(payload._sd) ? payload._sd : []);
  const disclosedClaims = {};

  for (const discB64 of disclosureParts) {
    const digest = sha256Base64Url(discB64);
    const decoded = parseJsonSegment(discB64, "SD-JWT disclosure");

    if (!Array.isArray(decoded) || decoded.length < 3) {
      throw new Error("Malformed disclosure: expected [salt, claimName, claimValue]");
    }

    const [, claimName, claimValue] = decoded;
    if (sdDigests.size > 0 && !sdDigests.has(digest)) {
      throw new Error(`Disclosure digest mismatch for claim "${claimName}"`);
    }

    disclosedClaims[claimName] = claimValue;
  }

  // Include non-hidden top-level claims (excluding JWT metadata & _sd)
  const reservedKeys = new Set(["iss", "sub", "aud", "exp", "nbf", "iat", "jti", "_sd", "cnf"]);
  const baseClaims = {};
  for (const [k, v] of Object.entries(payload)) {
    if (!reservedKeys.has(k)) {
      baseClaims[k] = v;
    }
  }

  return {
    header,
    payload,
    claims: {
      ...baseClaims,
      ...disclosedClaims,
    },
  };
}

/**
 * Extracts and merges verified claims from an array of SD-JWT strings.
 */
export function extractClaimsFromSdJwts(presentedSdJwts = [], { holderJwk = null } = {}) {
  const merged = {};
  const verifiedTokens = [];

  for (const token of presentedSdJwts) {
    const parsed = verifySdJwt(token, { holderJwk });
    Object.assign(merged, parsed.claims);
    verifiedTokens.push({
      iss: parsed.payload.iss ?? null,
      sub: parsed.payload.sub ?? null,
      disclosed_fields: Object.keys(parsed.claims),
    });
  }

  return { claims: merged, verifiedTokens };
}