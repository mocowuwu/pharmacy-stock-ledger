/**
 * Indonesian phone numbers, stored one way: `+6281234567890`.
 *
 * People write 0812-3456-7890, 62812..., +62 812...; stored as typed, the same
 * client would be three clients. Anything that is not a plausible number comes
 * back null. A foreign number keeps its own country code, but needs its `+`.
 */
export function normalisePhone(input: string): string | null {
  const plus = input.trim().startsWith("+");
  const digits = input.replace(/\D/gu, "");
  if (!digits) return null;
  let full: string;
  if (plus) full = digits;
  else if (digits.startsWith("0")) full = `62${digits.slice(1)}`;
  else if (digits.startsWith("62")) full = digits;
  else if (digits.startsWith("8")) full = `62${digits}`;
  else return null;
  return full.length >= 9 && full.length <= 15 ? `+${full}` : null;
}

/** A chat opened in WhatsApp with the message written; the person presses send. */
export function whatsappLink(phone: string, message: string): string {
  return `https://wa.me/${phone.replace(/\D/gu, "")}?text=${encodeURIComponent(message)}`;
}
