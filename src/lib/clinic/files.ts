/** What an uploaded file really is, read from its first bytes rather than from what the upload says. */
const SIGNATURES: Record<string, (b: Uint8Array) => boolean> = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8,
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/webp": (b) => b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45,
  "application/pdf": (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46,
};
export const IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
export const FORM_FILE_MIMES = [...IMAGE_MIMES, "application/pdf"] as const;

export function sniff(bytes: Uint8Array, allowed: readonly string[]): string | null {
  return allowed.find((mime) => SIGNATURES[mime](bytes)) ?? null;
}

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_FORM_FILE_BYTES = 6 * 1024 * 1024;
export const MAX_FORM_FILES = 5;
/** Everything on one form together: a page may send 16 MB at once. */
export const MAX_FORM_TOTAL_BYTES = 15 * 1024 * 1024;

/** A name safe to put in a header and on a disk. */
export const fileName = (name: string) => name.replace(/[^\p{L}\p{N}._ -]/gu, "_").trim().slice(-120) || "file";
