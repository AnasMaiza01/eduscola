/**
 * The platform inbox that receives new-lead alerts (contact + demo forms) and
 * plan-change requests: the same address the public site publishes
 * (`CONTACT_EMAIL` in apps/web/src/components/ContactSection.tsx).
 * `LEADS_NOTIFY_EMAIL` overrides it so a test/staging box can't page sales.
 */
export function leadsNotifyAddress(): string {
  return (process.env.LEADS_NOTIFY_EMAIL || 'contact@eduscola.net').trim();
}
