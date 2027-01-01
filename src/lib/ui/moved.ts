/**
 * Where each screen of the pharmacy's old interface is now.
 *
 * The clinic's screens do all of that work, so the old addresses answer with a
 * redirect: a bookmark, a link in an old email and the installed Android app
 * all still arrive. The most exact entry comes first; `:id` stands for one part
 * of the address and is carried over.
 */
const MOVED: ReadonlyArray<readonly [from: string, to: string]> = [
  ["/sell", "/clinic/till"],
  ["/sales/offline", "/clinic/products/offline"],
  ["/sales/:id/return", "/clinic/products/sales/:id"],
  ["/sales/:id", "/clinic/products/sales/:id"],
  ["/sales", "/clinic/products/sales"],
  ["/returns", "/clinic/products/returns"],
  ["/panel", "/clinic/products/panel"],
  ["/items/new", "/clinic/products/new"],
  ["/items/import", "/clinic/products/import"],
  ["/items/:id", "/clinic/products/:id"],
  ["/items", "/clinic/products"],
  ["/receive", "/clinic/products/receive"],
  ["/counts/new", "/clinic/products/counts"],
  ["/counts/:id", "/clinic/products/counts/:id"],
  ["/counts", "/clinic/products/counts"],
  ["/dispose/:id", "/clinic/products/dispose"],
  ["/dispose", "/clinic/products/dispose"],
  ["/transfers/new", "/clinic/products/transfers/new"],
  ["/transfers/:id", "/clinic/products/transfers/:id"],
  ["/transfers", "/clinic/products/transfers"],
  ["/alerts/rules", "/clinic/products/alerts/rules"],
  ["/alerts", "/clinic/products/alerts"],
  ["/suppliers", "/clinic/products/suppliers"],
  ["/categories", "/clinic/products/categories"],
  ["/reports/import", "/clinic/products/reports/import"],
  ["/reports/:id", "/clinic/products/reports/:id"],
  ["/reports", "/clinic/reports"],
  ["/attendance/clinics/new", "/clinic/attendance/places/new"],
  ["/attendance/clinics/:id", "/clinic/attendance/places/:id"],
  ["/attendance/clinics", "/clinic/attendance/places"],
  ["/attendance/people/new", "/clinic/attendance/people/new"],
  ["/attendance/people/:id/settings", "/clinic/attendance/people/:id/settings"],
  ["/attendance/people/:id", "/clinic/attendance/people/:id"],
  ["/attendance/people", "/clinic/attendance/people"],
  ["/attendance/report", "/clinic/attendance/hours"],
  ["/attendance/review", "/clinic/attendance/review"],
  ["/attendance", "/clinic/attendance"],
  ["/users/devices", "/clinic/settings/phones"],
  ["/users/new", "/clinic/employees"],
  ["/users/:id", "/clinic/employees/:id"],
  ["/users", "/clinic/employees"],
  ["/settings/app", "/clinic/app"],
  ["/settings/dashboards", "/clinic/dashboard/arrange"],
  ["/settings", "/clinic/settings"],
  ["/tutorials/:id", "/clinic/guides/:id"],
  ["/tutorials", "/clinic/guides"],
];

const parts = (path: string) => path.split("/").filter(Boolean);

/**
 * The address a screen moved to, or null for one that did not. Files that are
 * downloaded -- exports, import templates, the app itself -- still live at
 * their old addresses, one part deeper than any screen here, so they pass.
 */
export function movedTo(pathname: string): string | null {
  const asked = parts(pathname);
  for (const [from, to] of MOVED) {
    const want = parts(from);
    if (want.length !== asked.length || want.some((part, i) => part !== ":id" && part !== asked[i])) continue;
    return to.replace(":id", asked[want.indexOf(":id")] ?? "");
  }
  return null;
}

/** Downloads that kept their addresses. The test holds this list against the routes that exist. */
export const STILL_HERE = [
  "/attendance/report/export", "/items/import/template", "/panel/export", "/reports/sales/export", "/reports/import/template", "/settings/app/download",
] as const;
