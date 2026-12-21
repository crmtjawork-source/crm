// Must stay identical to the SQL function normalize_phone() in
// supabase/migrations/20260923000000_messaging_and_lead_ads.sql — the
// generated contacts.phone_digits column is built with the SQL version and
// looked up with this one.
export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  if (/^0\d{8,9}$/.test(digits)) return `972${digits.slice(1)}`;
  return digits;
}

// How a phone is STORED on a lead: the plain Israeli form (0501234567), never with the country code
// (972501234567 / +972…). Foreign numbers are kept as typed. Matching and WhatsApp sending are unaffected:
// the generated phone_digits column and normalizePhone() both turn 05… back into 972….
export function toLocalPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const raw = phone.trim();
  let digits = raw.replace(/\D/g, "");
  if (!digits) return raw || null;
  if (digits.startsWith("00972")) digits = digits.slice(2);
  if (/^972[2-9]\d{7,8}$/.test(digits)) return `0${digits.slice(3)}`;
  if (/^5\d{8}$/.test(digits)) return `0${digits}`;
  if (/^0\d{8,9}$/.test(digits)) return digits;
  return raw;
}
