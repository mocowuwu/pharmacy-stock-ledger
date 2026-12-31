import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { batches, clients, clinicEmployees, clinicShifts, items, suppliers, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { savePackage, saveCategory, saveResource, saveService, type ServiceInput } from "@/lib/clinic/catalogue";
import { createClient } from "@/lib/clinic/clients";
import { receiveStock, type Executor } from "@/lib/stock/ledger";
import { addDays, today } from "@/lib/format/date";

/** A small clinic: one owner, two people who work every day, one category. */
export async function seedClinic(ex: Executor) {
  const [{ id: ownerId }] = await ex
    .insert(users)
    .values({ username: "owner", fullName: "Owner", passwordHash: "x", isOwner: true })
    .returning({ id: users.id });
  const people: string[] = [];
  for (const name of ["Dewi", "Rani"]) {
    const [{ id }] = await ex
      .insert(users)
      .values({ username: name.toLowerCase(), fullName: name, passwordHash: "x" })
      .returning({ id: users.id });
    await ex.insert(clinicEmployees).values({ userId: id, displayName: name, createdBy: ownerId });
    await ex.insert(clinicShifts).values(
      [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ userId: id, weekday, startMinute: 540, endMinute: 1020 })),
    );
    people.push(id);
  }
  const category = await saveCategory(ex, { name: "Facial", color: "#3a8fb7" });
  const [{ id: supplierId }] = await ex
    .insert(suppliers)
    .values({ name: "PBF" })
    .returning({ id: suppliers.id });

  let code = 0;
  return {
    ownerId,
    dewi: people[0],
    rani: people[1],
    async service(input: Partial<ServiceInput> = {}) {
      code += 1;
      return saveService(
        ex,
        {
          code: `S${code}`, name: `Service ${code}`, categoryId: category.id, price: 300_000,
          durationMinutes: 60, taxable: false, depositMode: "none", depositValue: 0,
          onlineBookable: true, employeeIds: [], resourceIds: [], consumables: [], ...input,
        },
        ownerId,
      );
    },
    room: (name: string) => saveResource(ex, { name, kind: "room", branchId: MAIN_BRANCH_ID }),
    pack: (serviceId: string, qty: number, price: number) =>
      savePackage(ex, { name: "Paket", price, taxable: false, items: [{ serviceId, qty }] }, ownerId),
    async client(firstName: string, phone?: string) {
      return createClient(ex, { firstName, phone }, { actorId: ownerId });
    },
    async item(name: string, price = 50_000) {
      code += 1;
      const [row] = await ex
        .insert(items)
        .values({ code: `I${code}`, genericName: name, form: "other", unit: "pcs", drugClass: "bebas", defaultPrice: price })
        .returning({ id: items.id });
      return row.id;
    },
    async stock(itemId: string, qty: number, days = 200) {
      const { batchId } = await receiveStock(ex, {
        branchId: MAIN_BRANCH_ID,
        itemId, lotNumber: `L${qty}-${days}`, expiryDate: addDays(today(), days), supplierId,
        receivedDate: today(), qty, unitCost: 10_000, performedBy: ownerId,
      });
      return batchId;
    },
    async left(batchId: string) {
      const [row] = await ex.select({ q: batches.qtyRemaining }).from(batches).where(eq(batches.id, batchId));
      return row.q;
    },
    clients,
  };
}
