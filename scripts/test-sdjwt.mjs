import { createHash } from "node:crypto";
import { verifySdJwt } from "../lib/sdjwt.mjs";

const b64url = (objOrStr) => {
  const raw = typeof objOrStr === "string" ? objOrStr : JSON.stringify(objOrStr);
  return Buffer.from(raw, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
};

const sha256B64Url = (str) =>
  createHash("sha256")
    .update(str)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

const discIncome = b64url(["salt-123", "annual_income", 165000]);
const discState = b64url(["salt-456", "domicile_state", "Maharashtra"]);

const header = b64url({ alg: "none", typ: "sd+jwt" });
const payload = b64url({
  iss: "did:example:issuer-mh",
  sub: "citizen-001",
  _sd: [sha256B64Url(discIncome), sha256B64Url(discState)],
  age: 21,
});

const compactSdJwt = `${header}.${payload}.sig~${discIncome}~${discState}~`;
const result = verifySdJwt(compactSdJwt);
console.log("Verified SD-JWT claims:", result.claims);