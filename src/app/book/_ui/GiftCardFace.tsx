import type { CSSProperties } from "react";

/** The built-in designs, drawn rather than stored, in the shop's own colour. */
const FACES: Record<string, CSSProperties> = {
  plain: { background: "var(--brand)", color: "#ffffff" },
  flowers: {
    background: "radial-gradient(circle at 12% 18%, #ffffff66 0 9%, transparent 10%), radial-gradient(circle at 88% 82%, #ffffff55 0 14%, transparent 15%), radial-gradient(circle at 82% 14%, #ffffff33 0 6%, transparent 7%), radial-gradient(circle at 22% 88%, #ffffff33 0 7%, transparent 8%), var(--brand)",
    color: "#ffffff",
  },
  confetti: {
    background: "repeating-linear-gradient(35deg, color-mix(in oklab, var(--brand) 22%, white) 0 14px, #ffffff 14px 28px)",
    color: "#17141f",
  },
  night: { background: "linear-gradient(150deg, #17141f, color-mix(in oklab, var(--brand) 55%, #17141f))", color: "#ffffff" },
};

/** One gift card as it will look. An uploaded picture is shown as it is, with the amount under it. */
export function GiftCardFace({ design, brand, amount, to }: { design: string; brand: string; amount?: string; to?: string | null }) {
  const face = FACES[design];
  if (!face) {
    return (
      <span className="block overflow-hidden rounded-xl border border-rule bg-surface">
        {/* eslint-disable-next-line @next/next/no-img-element -- the clinic's own picture, served by this app */}
        <img src={`/book/image/${design}`} alt="" className="aspect-[8/5] w-full object-cover" />
        {amount && <span className="tabular block px-4 py-2 font-semibold">{amount}</span>}
      </span>
    );
  }
  return (
    <span className="flex aspect-[8/5] w-full flex-col justify-between overflow-hidden rounded-xl p-[8%] text-left" style={face}>
      <span className="truncate font-semibold">{brand}</span>
      <span>{to && <span className="block truncate text-sm">{to}</span>}{amount && <span className="tabular block text-2xl font-semibold">{amount}</span>}</span>
    </span>
  );
}
