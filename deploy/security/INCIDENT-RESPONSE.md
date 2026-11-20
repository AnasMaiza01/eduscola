# Security Incident Response Runbook (Layer 9.2)

A short, do-this-now playbook. Keep it printable and current. Practice it once.

## Roles (assign names/contacts before you need them)
| Role | Responsibility | Who |
|---|---|---|
| **Incident Commander (IC)** | Owns the response, makes the call to shut down / restore | _____ |
| **Technical Lead** | Investigates, contains, applies fixes | _____ |
| **Communications Lead** | Notifies affected tenants, authorities (GDPR: 72h), status page | _____ |

## Severity
- **SEV-1** confirmed data breach / attacker in the system / secret leaked.
- **SEV-2** active attack, no confirmed access (brute force, DDoS).
- **SEV-3** suspicious activity, needs investigation.

## Steps

### 1. Detect & declare (0–15 min)
- Trigger sources: fail2ban bans spike, 5xx alert, DB anomaly, new-IP admin
  login, external report. IC declares severity and opens an incident channel.

### 2. Contain (immediate)
- **Attack in progress:** Cloudflare → "I'm Under Attack"; tighten `RATE_LIMIT`;
  fail2ban ban the source; `ufw deny from <ip>`.
- **Account compromise:** rotate that user's password (forces logout via §1.3);
  if broad, rotate `AUTH_SECRET` → invalidates ALL tokens (everyone re-logs-in).
- **Secret/key leak:** rotate the leaked secret NOW (`AUTH_SECRET`,
  `DATA_ENCRYPTION_KEY` — re-encrypt data, `BREVO_API_KEY`, `ANTHROPIC_API_KEY`, `MISTRAL_API_KEY`,
  DB creds). Revoke exposed API keys/tokens.
- **Host compromise:** isolate (pull from Cloudflare / firewall off 443),
  snapshot for forensics, do **not** wipe yet.

### 3. Eradicate & recover
- Patch the vector; verify `npm run build && npm run boundaries && npm run e2e:*`.
- Restore from a known-good **encrypted** backup if data integrity is in doubt
  (test-restore procedure in SECURITY-HARDENING §3).
- Bring services back behind the WAF; watch logs/alerts closely.

### 4. Notify (Communications Lead)
- **GDPR:** a personal-data breach must be reported to the supervisory authority
  within **72 hours**, and affected individuals "without undue delay" if high risk.
- Use the pre-written template below. Be factual: what happened, what data, what
  you're doing, what they should do.

### 5. Post-incident (within 1 week)
- Blameless write-up: timeline, root cause, what worked, action items with owners.
- Add detection/tests so the same class can't recur silently.

---

## Pre-written notification template
```
Subject: Security notice regarding your EduScola account

Dear [Tenant/Admin name],

We are writing to inform you of a security incident detected on [date/time UTC].

What happened: [1–2 factual sentences].
Data involved: [what was / was not affected].
What we have done: [containment + fixes already applied].
What you should do: [e.g. reset your password at https://.../verify, review recent activity].

We take the security of your data extremely seriously and will share further
updates at [status page / contact]. You can reach our security team at
[security@yourdomain].

— The EduScola Security Team
```

## Quick command reference
```
# Ban an IP at the host firewall
sudo ufw deny from <ip>

# See current fail2ban bans
sudo fail2ban-client status eduscola-auth

# Force-invalidate every session (after rotating AUTH_SECRET in env)
pm2 restart eduscola2-backend        # or: docker compose up -d gateway core

# Tail auth failures
grep AUTH_FAIL /root/.pm2/logs/eduscola2-backend-out.log | tail -50
```
