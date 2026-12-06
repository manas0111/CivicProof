CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Citizens
CREATE TABLE citizens (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name       TEXT NOT NULL,
    phone_hash      TEXT UNIQUE NOT NULL,
    holder_jwk      JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Citizen Claim Vault (stores issued SD-JWTs)
CREATE TABLE verifiable_credentials (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    citizen_id          UUID NOT NULL REFERENCES citizens(id) ON DELETE CASCADE,
    vct                 TEXT NOT NULL,
    issuer_did          TEXT NOT NULL,
    sd_jwt_compact      TEXT NOT NULL,
    claim_keys          TEXT[] NOT NULL,
    issued_at           TIMESTAMPTZ NOT NULL,
    expires_at          TIMESTAMPTZ,
    revoked             BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX idx_vc_citizen_active ON verifiable_credentials (citizen_id) WHERE revoked = FALSE;

-- 3. Compiled Policy Rulebooks
CREATE TABLE policy_rulebooks (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_code         TEXT NOT NULL,
    version             INT NOT NULL,
    title               TEXT NOT NULL,
    department          TEXT NOT NULL,
    source_pdf_sha256   TEXT NOT NULL,
    source_pdf_url      TEXT,
    compiled_json       JSONB NOT NULL,
    rulebook_sha256     TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUPERSEDED')),
    published_by        TEXT,
    published_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (scheme_code, version)
);

-- 4. Applications
CREATE TABLE applications (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    citizen_id              UUID NOT NULL REFERENCES citizens(id),
    rulebook_id             UUID NOT NULL REFERENCES policy_rulebooks(id),
    presented_sd_jwts       JSONB NOT NULL,
    self_declared_answers   JSONB NOT NULL DEFAULT '{}'::jsonb,
    evaluation_trace        JSONB NOT NULL,
    contradictions          JSONB NOT NULL DEFAULT '[]'::jsonb,
    routing_bucket          TEXT NOT NULL CHECK (
                                routing_bucket IN ('FAST_TRACK', 'EXCEPTION_DESK', 'INELIGIBLE')
                            ),
    decision_status         TEXT NOT NULL DEFAULT 'PENDING' CHECK (
                                decision_status IN ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED')
                            ),
    officer_id              TEXT,
    officer_notes           TEXT,
    issued_permit_vc_id     UUID REFERENCES verifiable_credentials(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at              TIMESTAMPTZ
);
CREATE INDEX idx_apps_queue ON applications (routing_bucket, decision_status);

-- 5. Append-Only Hash-Chained Audit Ledger
CREATE TABLE audit_events (
    seq_id                  BIGSERIAL PRIMARY KEY,
    application_id          UUID NOT NULL REFERENCES applications(id),
    event_type              TEXT NOT NULL,
    rulebook_sha256         TEXT NOT NULL,
    disclosed_claim_hashes  TEXT[] NOT NULL,
    deterministic_verdict   JSONB NOT NULL,
    actor_id                TEXT NOT NULL,
    prev_event_hash         TEXT NOT NULL,
    event_hash              TEXT NOT NULL UNIQUE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Block UPDATE/DELETE on audit_events
CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is append-only; mutations are forbidden';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_immutable
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();