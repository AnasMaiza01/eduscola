#!/usr/bin/env node
/**
 * Generate the platform's Web Push sender identity (VAPID, RFC 8292).
 *
 *   node scripts/generate-vapid-keys.mjs
 *
 * Prints three lines to add to the environment of the CORE process (dev: .env;
 * production: the PM2 config, never .env.production). Nothing is written anywhere.
 *
 * ONE pair for the whole platform, generated ONCE. Every browser subscription is
 * bound to the public key it was created with: replacing the pair silently
 * invalidates every device, and each user has to turn notifications on again.
 * The private key is a credential — it never goes in the repository.
 */
import { createECDH } from 'node:crypto';

const ecdh = createECDH('prime256v1');
ecdh.generateKeys();
console.log(`VAPID_PUBLIC_KEY=${ecdh.getPublicKey().toString('base64url')}`);
console.log(`VAPID_PRIVATE_KEY=${ecdh.getPrivateKey().toString('base64url')}`);
console.log('VAPID_SUBJECT=mailto:<an address the push services can reach about this sender>');
