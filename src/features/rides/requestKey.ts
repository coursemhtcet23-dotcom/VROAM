/**
 * Idempotency key for create_ride: an RFC 4122 version-4 UUID. It only has to be unique per
 * creator (the database scopes it to creator_id), so `Math.random` is sufficient here; it is
 * not used for anything security-sensitive.
 */
export function newRequestKey(random: () => number = Math.random): string {
  const bytes = Array.from({ length: 16 }, () => Math.floor(random() * 256));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
