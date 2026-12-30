import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { clockIn, parseClock } from "@/lib/attendance/schedule";
import { bookingChoices, listWaitlist, readBook } from "@/lib/dal/clinic/book";
import { pickClient } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { pharmacyTimezone, today as todayIn } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { dayParam } from "../_ui/day";
import { mondayOf } from "../_ui/time";
import { BookScreen } from "./_book/BookScreen";
import { BookTabs } from "./_book/BookTabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.book") };
}

export default async function BookPage({ searchParams }: PageProps<"/clinic">) {
  const session = await requirePermission("clinic.view");
  const t = await getTranslations();
  const settings = await getSettings();
  const query = await searchParams;
  const today = todayIn();
  const day = dayParam(query.day, today);
  const view = query.view === "week" || query.view === "rooms" ? query.view : "day";
  const mayBook = can(session.grant, "clinic.book");

  const choices = await bookingChoices();
  const [book, waitlist, bookFor] = await Promise.all([
    readBook(view === "week" ? { from: mondayOf(day), days: 7 } : { from: day, days: 1 }),
    mayBook ? listWaitlist() : Promise.resolve([]),
    // "Book" on a client's profile lands here with the client already chosen.
    mayBook && typeof query.book === "string" && isUuid(query.book) ? pickClient(query.book) : Promise.resolve(null),
  ]);
  const asked = typeof query.employee === "string" ? query.employee.split(",") : [];
  const people = book.employees.filter((e) => asked.includes(e.id)).map((e) => e.id);
  const branchId = book.branches.some((b) => b.id === query.branch) ? String(query.branch) : null;
  const now = new Date();
  return (
    // The book fills the screen between the bars and scrolls inside itself.
    <div className="flex h-[calc(100dvh-7.5rem-1px-env(safe-area-inset-bottom))] min-h-[30rem] flex-col md:h-[calc(100dvh-4.25rem-1px)] print:h-auto">
      {/* Paper gets the day on its side; the global print rule is the receipt roll. */}
      <style>{"@media print { @page { size: A4 landscape; margin: 10mm; } }"}</style>
      <BookTabs grant={session.grant} />
      <BookScreen
        book={book} choices={choices} waitlist={waitlist} day={day} view={view} people={people} branchId={branchId} today={today} bookFor={bookFor}
        openTicket={typeof query.ticket === "string" && isUuid(query.ticket) ? query.ticket : null}
        nowMinute={parseClock(clockIn(now, pharmacyTimezone())) ?? 0} brand={settings.businessName || t("app.name")}
        rights={{
          book: mayBook, addClient: can(session.grant, "clinic.clients"), checkout: can(session.grant, "clinic.checkout"),
          price: can(session.grant, "clinic.price"), products: can(session.grant, "sales.create"),
          records: can(session.grant, "clinic.records"), manage: can(session.grant, "clinic.manage"), requests: can(session.grant, "clinic.requests"),
        }}
      />
    </div>
  );
}
