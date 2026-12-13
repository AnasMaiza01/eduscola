# Compliance & Privacy Audit — EduScola

Cross-references `FINDINGS.md`. Jurisdiction assumed: **Tunisia** (education sector) with **GDPR-readiness** as an enterprise requirement. This is an engineering assessment, not legal advice.

## 1. Data protection (GDPR / Loi 2004-63)

| Requirement | State | Evidence |
|---|---|---|
| Lawful basis / consent capture | ✅ Pre-enrolment consent `z.literal(true).optional()`, timestamped server-side | contracts + pre-enrol controllers |
| PII minimisation in transport logs | ⚠️ Partial — failed-login logs attempted email (SEC-12) | `auth.controller.ts:369` |
| Encryption in transit | ✅ HSTS on, `Secure` cookies | prod config |
| Encryption at rest | ⚠️ Partial — control-plane PII + some plugin fields encrypted; **student PII plaintext** (SEC-05) | `field-cipher.ts`, tenant schema |
| Right of access (DSAR export) | ❌ No per-subject export workflow (COMP-02) | repo grep |
| Right to erasure | ⚠️ Tenant-level purge only; no per-person erase/anonymise (COMP-02) | `provisioning.service.ts:234-278` |
| Retention limits | ⚠️ Analytics retention method exists but **unscheduled** (COMP-01); academic records retained by policy | `control-plane.repo.ts:2439` |
| Data residency | ⚠️ Single-host Postgres/PM2; hosting location not declared in repo | — |
| Breach notification tooling | ❌ None (no incident registry/notification workflow) | — |
| Sub-processor / DPIA docs | ❌ Not present in repo | — |
| Audit trail for personal-data changes | ⚠️ Success-only, no before/after (REL-02) | `audit.interceptor.ts` |

**Student/minor data** is the highest-sensitivity class and is stored plaintext with broad cascade deletes — the weakest area for privacy compliance.

## 2. Security compliance posture

- **Strong:** parameterised SQL, pinned JWT algorithm, Argon2id, anti-enumeration, anti-spoof client IP, impersonation restrictions, Super Admin MFA gate, tenant isolation verification.
- **Weak (findings):** MFA bypass (SEC-01), no refresh rotation (SEC-02), in-memory revocation (SEC-03), AV off + partial coverage (SEC-04), CSRF/CSP/email-verification/MFA toggles off in prod (SEC-06/07/08), no account lockout (SEC-09).
- **Supply chain:** no dependency/secret/container scanning; `xlsx@0.18.5` advisories (DEP-01, OPS-03).
- **Logging of security events:** auth-failure warnings present but no central alerting (OPS-05).

## 3. Records & academic integrity

- **Grade/payment changes:** written in transactions (good) but audit is outside the transaction and lacks before/after (REL-02) → cannot fully prove who changed a mark/amount to what.
- **Transcripts/documents:** generated from templates with hard-400 on template failure (no silent wrong PDF) — good integrity posture.
- **Deletion safety:** tenant purge is delayed/audited; broad `Cascade` on student delete is a risk if any hard-delete path exists (verify soft-delete enforcement).

## 4. Accessibility (as compliance)

- `alt` attributes present (decorative `alt=""`), 635 aria/role usages, keyboard-close modals, `aria-live` toasts/assistant status.
- **No axe/WCAG 2.2 AA run** in this audit → **NOT VERIFIED**. If public-sector procurement requires WCAG AA, a dedicated audit is required before claiming conformance.
- Legal pages and cookie banner are French literals; public-site French wording validated per project spec.

## 5. Operational compliance

- **Backups unencrypted** and restore unverified (OPS-04) — a controls gap for confidentiality and availability.
- **No pre-migrate backup/rollback** (OPS-01) — change-management/availability risk.
- **No SLOs / alerting** (OPS-05) — cannot evidence availability commitments.
- **No documented incident response / DR runbook** in repo.

## 6. Summary of compliance findings

| ID | Severity | Summary |
|---|---|---|
| SEC-05 | High | Student/tenant PII plaintext at rest. |
| COMP-01 | Medium | Analytics retention never enforced. |
| COMP-02 | Medium | No per-subject DSAR export/erasure. |
| OPS-04 | Medium | Unencrypted, unverified backups. |
| REL-02 | Medium | Audit trail lacks before/after and failure events. |
| OPS-05 | Medium | No monitoring/alerting to evidence availability. |
| SEC-06/07/08 | Medium | Security toggles off in production. |

## 7. Compliance verdict

Consent capture, encryption primitives, isolation, and anti-enumeration are in place, but **per-subject privacy rights, retention enforcement, audit fidelity, backup confidentiality, and monitoring evidence are missing or partial**. Not enterprise/government-ready for personal-data compliance. **Compliance 4.0/10.**

### Minimum to close
1. Encrypt student/parent PII (SEC-05) or formally accept with encrypted backups + disk encryption.
2. Schedule retention (COMP-01) and add an audited DSAR export/erase workflow (COMP-02).
3. Make audit transactional with before/after and failure events (REL-02).
4. Enable security toggles (SEC-06/07/08) and add account lockout (SEC-09).
5. Encrypted, tested backups (OPS-04) and pre-migrate backup/rollback (OPS-01).
6. Run a WCAG 2.2 AA audit before claiming accessibility conformance.
