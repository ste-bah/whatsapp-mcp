/**
 * Phone number normalization utilities.
 * Converts human-readable numbers to WhatsApp JID format.
 *
 * Security: Never log full phone numbers — redact to last 4 digits.
 */

import { parsePhoneNumber, isValidPhoneNumber } from 'libphonenumber-js';

/**
 * Convert a phone number or JID to WhatsApp JID format.
 * Accepts: +44 7700 900000, 447700900000, 44-7700-900000, group@g.us
 */
export function toJid(input: string): string {
  // Already a JID
  if (input.includes('@')) {
    return input;
  }

  // Strip all non-digit characters except leading +
  const cleaned = input.replace(/[^\d+]/g, '');

  // Try parsing as phone number
  try {
    if (isValidPhoneNumber(cleaned) || isValidPhoneNumber('+' + cleaned)) {
      const parsed = parsePhoneNumber(cleaned.startsWith('+') ? cleaned : '+' + cleaned);
      if (parsed) {
        // E.164 without the + prefix, then @s.whatsapp.net
        const e164 = parsed.number.replace('+', '');
        return `${e164}@s.whatsapp.net`;
      }
    }
  } catch {
    // Fall through to raw format
  }

  // Fallback: treat as raw number
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length >= 7 && digits.length <= 15) {
    return `${digits}@s.whatsapp.net`;
  }

  throw new Error(`Invalid phone number or JID: ${redactNumber(input)}`);
}

/**
 * Redact a phone number for safe logging (show only last 4 digits).
 */
export function redactNumber(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return '****' + digits.slice(-4);
}

/**
 * Extract a display name from a JID.
 */
export function jidToDisplay(jid: string): string {
  if (jid.endsWith('@g.us')) return jid.split('@')[0];
  const num = jid.split('@')[0];
  return '+' + num;
}
