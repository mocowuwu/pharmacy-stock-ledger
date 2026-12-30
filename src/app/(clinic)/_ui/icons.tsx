/** The clinic's icons: one weight, one grid, drawn here so nothing is fetched. */
const PATHS = {
  dashboard: "M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z",
  book: "M5 5.5h14v14H5zM5 9.5h14M8.5 3.5v4M15.5 3.5v4M13 13h3v3h-3z",
  checkout: "M3 4h2.5l2 10.5h10L20 7.5H6.3M9 19.5a1 1 0 1 0 0-.1M16 19.5a1 1 0 1 0 0-.1",
  requests: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M3.5 12h17M12 3.5c5 5 5 12 0 17M12 3.5c-5 5-5 12 0 17",
  clients: "M12 12a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6M4.5 20c.4-3.6 3.4-5.4 7.5-5.4s7.1 1.8 7.5 5.4z",
  services: "M12 3.5c1.8 3.2 1.8 5.8 0 9-1.8-3.2-1.8-5.8 0-9M12 12.5c3.3-3 6-3.7 8.8-3-1 4-4 6.5-8.8 6.5s-7.8-2.5-8.8-6.5c2.8-.7 5.5 0 8.8 3M8 20h8",
  employees: "M4 8h16v12H4zM9.5 8V5h5v3M9.5 13.5a1.8 1.8 0 1 0 0-.1M7 17.5c.3-1.3 1.2-2 2.5-2s2.2.7 2.5 2M14.5 12.5H18M14.5 15.5H18",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  reports: "M5 20V10M10 20V5M15 20v-8M20 20V8M3 20h19",
  giftCards: "M4 9h16v11H4zM3 6h18v3H3zM12 6v14M12 6c-1-3-5-3-5-1s3 1 5 1c2 0 5 1 5-1s-4-2-5 1",
  packages: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  resources: "M4 20V5h10v15M14 9h6v11M2.5 20h19M10.5 12.5h.01",
  forms: "M6 3.5h9l4 4V20.5H6zM14.5 3.5V8H19M9 12.5h7M9 16h5",
  schedule: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 7.5V12l3 2",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1",
  bookingPage: "M4 5h16v14H4zM4 9h16M7 7h.01M9.5 7h.01M8 13h8M8 16h5",
  waitlist: "M4 6h10M4 11h10M4 16h6M17 13v6M14 16h6",
  close: "M6 6l12 12M18 6L6 18",
  left: "M14.5 6l-6 6 6 6",
  right: "M9.5 6l6 6-6 6",
  down: "M6 9.5l6 6 6-6",
  plus: "M12 5v14M5 12h14",
  print: "M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z",
  search: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M16 16l4.5 4.5",
  trash: "M5 7h14M9.5 7V4.5h5V7M7 7l1 13h8l1-13M10.5 10.5v6M13.5 10.5v6",
  repeat: "M5 11V9.5a3 3 0 0 1 3-3h10M15.5 3.5l3 3-3 3M19 13v1.5a3 3 0 0 1-3 3H6M8.5 20.5l-3-3 3-3",
  note: "M5 4.5h14v10l-5 5H5zM14 19.5v-5h5M8.5 8.5h7M8.5 12h4",
  check: "M5 12.5l4.5 4.5L19 7.5",
  phone: "M6.5 3.5h3l1.5 4.5-2 1.5c1 2.3 2.7 4 5 5l1.5-2 4.5 1.5v3c0 1.4-1 2.5-2.5 2.5C10 19.5 4 13 4 6c0-1.5 1-2.5 2.5-2.5",
  chat: "M4 5h16v11H9.5L5.5 20v-4H4z",
  pharmacy: "M4 9.5L5.5 4h13L20 9.5M5 9.5V20h14V9.5M4 9.5h16M12 12v5M9.5 14.5h5",
  out: "M14 4.5H5.5v15H14M10.5 12H20M16.5 8.5L20 12l-3.5 3.5",
  up: "M12 19V6M6.5 11.5L12 6l5.5 5.5",
  drag: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  camera: "M4 8h3.5L9 5.5h6L16.5 8H20v11H4zM12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, className = "" }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={name === "more" || name === "drag" ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
