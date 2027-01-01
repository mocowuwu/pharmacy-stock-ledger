const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Black or white, whichever the clinic's own category colour can carry. */
export const inkOn = (hex: string): string => (luminance(hex) > 0.36 ? "#17141f" : "#ffffff");

/** A breath of the clinic's colour, for a ground that dark words stand on. */
export function pale(hex: string): string {
  let color = hex.toLowerCase();
  for (let i = 0; i < 40 && luminance(color) < 0.86; i += 1) {
    color = `#${channels(color).map((c) => Math.round(c + (255 - c) * 0.12).toString(16).padStart(2, "0")).join("")}`;
  }
  return color;
}

/** The clinic's colour, darkened only as far as white needs to be read on it. */
export function readable(hex: string): string {
  let color = hex.toLowerCase();
  for (let i = 0; i < 40 && 1.05 / (luminance(color) + 0.05) < 4.5; i += 1) {
    color = `#${channels(color).map((c) => Math.floor(c * 0.94).toString(16).padStart(2, "0")).join("")}`;
  }
  return color;
}
