"use server";

import { importFileToCsv } from "@/lib/catalogue/import";
import { barcodeInput, categoryInput, itemInput, supplierInput } from "@/lib/catalogue/validation";
import * as alerts from "@/lib/dal/alerts";
import * as catalogue from "@/lib/dal/catalogue";
import { findProducts } from "@/lib/dal/clinic/orders";
import * as counts from "@/lib/dal/counts";
import { createDisposal } from "@/lib/dal/disposal";
import * as history from "@/lib/dal/history";
import { commitImport, previewImport } from "@/lib/dal/import";
import * as offline from "@/lib/dal/offline";
import * as panel from "@/lib/dal/panel";
import * as sales from "@/lib/dal/sales";
import * as stock from "@/lib/dal/stock";
import * as transfers from "@/lib/dal/transfers";
import { historyFileToCsv } from "@/lib/history/import";
import type { RawPanelInput } from "@/lib/panel/entries";
import { receiveLineInput } from "@/lib/stock/validation";
import { attempt, change, type Failure } from "./result";

/**
 * The Products section's server actions: the pharmacy's own functions, called
 * from the clinic. No rule about stock lives here. What a form sends goes
 * through the same checks as the pharmacy's form, and each function asks for
 * its own permission.
 */

type Raw = Record<string, string>;
type Args<F extends (...args: never[]) => unknown> = Parameters<F>;

/** What is wrong with which field. The words are the pharmacy's, under `errors`. */
function badFields(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): Failure {
  const fields: Record<string, string> = {};
  for (const issue of issues) fields[String(issue.path[0] ?? "form")] ??= issue.message;
  return { ok: false, error: "clinic.stock.checkFields", code: "fields", fields };
}

/* ---- products */
export async function findProductsAction(text: string) {
  return attempt(() => findProducts(text));
}
export async function saveProductAction(id: string | null, raw: Raw) {
  const parsed = itemInput.safeParse(raw);
  if (!parsed.success) return badFields(parsed.error.issues);
  const taken = await attempt(async () => (parsed.data.code ? catalogue.isCodeTaken(parsed.data.code, id ?? undefined) : false));
  if (!taken.ok) return taken;
  if (taken.data) return badFields([{ path: ["code"], message: "code_taken" }]);
  return change(async () => {
    const saved = id ? await catalogue.updateItem(id, parsed.data) : await catalogue.createItem(parsed.data);
    return { id: saved.id, name: [saved.genericName, saved.strength].filter(Boolean).join(" ") };
  });
}
export async function productStatusAction(id: string, archived: boolean) {
  return change(async () => void (await catalogue.setItemStatus(id, archived ? "archived" : "active")));
}
export async function addBarcodeAction(itemId: string, raw: Raw) {
  const parsed = barcodeInput.safeParse(raw);
  if (!parsed.success) return badFields(parsed.error.issues);
  const known = await attempt(() => catalogue.findItemByBarcode(parsed.data.barcode));
  if (!known.ok) return known;
  if (known.data) return { ok: false as const, error: "clinic.stock.barcodeTaken", code: "barcode_taken", detail: { name: known.data.item.genericName } };
  return change(async () => void (await catalogue.addBarcode(itemId, parsed.data)));
}
export async function removeBarcodeAction(id: string) {
  return change(async () => void (await catalogue.removeBarcode(id)));
}
export async function addCategoryAction(raw: Raw) {
  const parsed = categoryInput.safeParse(raw);
  if (!parsed.success) return badFields(parsed.error.issues);
  const known = await attempt(() => catalogue.listCategories());
  if (!known.ok) return known;
  if (known.data.some((c) => c.name.toLowerCase() === parsed.data.name.toLowerCase())) return { ok: false as const, error: "clinic.stock.nameTaken", code: "name_taken" };
  return change(async () => void (await catalogue.createCategory(parsed.data.name)));
}
export async function saveSupplierAction(id: string | null, raw: Raw) {
  const parsed = supplierInput.safeParse(raw);
  if (!parsed.success) return badFields(parsed.error.issues);
  return change(async () => void (id ? await catalogue.updateSupplier(id, parsed.data) : await catalogue.createSupplier(parsed.data)));
}

/** Reads a catalogue file and says what is wrong with it. Nothing is written yet. */
export async function checkCatalogueAction(body: FormData) {
  const read = await readFile(body, importFileToCsv);
  if (!read.ok) return read;
  return attempt(async () => { const p = await previewImport(read.data.csv); return { csv: read.data.csv, valid: p.validRows.length, total: p.totalRows, errors: p.errors }; });
}
/** The file is checked again as it goes in: a category may have been renamed since. */
export async function importCatalogueAction(csv: string) {
  return change(() => commitImport(csv));
}
async function readFile(body: FormData, turn: (bytes: Uint8Array) => { csv: string } | { error: string }) {
  const file = body.get("file");
  const refuse = (code: string): Failure => ({ ok: false, error: `errors.${code}`, code });
  if (!(file instanceof File) || file.size === 0) return refuse("no_file");
  const read = turn(new Uint8Array(await file.arrayBuffer()));
  return "error" in read ? refuse(read.error) : { ok: true as const, data: { csv: read.csv, name: file.name } };
}

/* ---- receiving */
export async function scanAction(raw: string) {
  return attempt(async () => {
    const { scan, item, packSize } = await stock.lookupScan(raw);
    if (scan.kind === "unreadable") return { kind: "unreadable" as const };
    const [code, lot, expiry] = scan.kind === "gs1" ? [scan.gtin, scan.lotNumber, scan.expiryDate] : [scan.code, null, null];
    const found = item && { id: item.id, name: [item.genericName, item.strength].filter(Boolean).join(" "), unit: item.unit, packSize: packSize ?? item.packSize };
    return { kind: found ? ("found" as const) : ("unknown" as const), item: found, code, lot, expiry };
  });
}
/** Books in one box. A code nobody knew yet is kept with the product it turned out to be. */
export async function receiveAction(raw: Raw, unknownCode: string | null) {
  const parsed = receiveLineInput.safeParse(raw);
  if (!parsed.success) return badFields(parsed.error.issues);
  return change(async () => {
    await stock.receiveDelivery(parsed.data);
    // The stock is in either way: somebody without the right to edit products still receives.
    const kept = unknownCode ? await attempt(() => stock.attachBarcode(parsed.data.itemId, unknownCode, null)) : null;
    return { qty: parsed.data.qty, codeKept: kept?.ok ?? false };
  });
}

/* ---- counting and writing off */
export async function startCountAction(input: Args<typeof counts.startCount>[0]) {
  return change(async () => (await counts.startCount(input)).countId);
}
export async function saveCountAction(lines: Array<Args<typeof counts.saveCountLine>[0]>) {
  return change(async () => { for (const line of lines) await counts.saveCountLine(line); });
}
export async function postCountAction(id: string) {
  return change(() => counts.postStockCount(id));
}
export async function cancelCountAction(id: string) {
  return change(async () => void (await counts.cancelStockCount(id)));
}
export async function disposeAction(input: Args<typeof createDisposal>[0]) {
  return change(async () => (await createDisposal(input)).disposalNumber);
}

/* ---- between two locations */
export async function findToSendAction(text: string) {
  return attempt(() => transfers.findToSend(text));
}
export async function sendTransferAction(input: Args<typeof transfers.createTransfer>[0]) {
  return change(() => transfers.createTransfer(input));
}
export async function receiveTransferAction(id: string) {
  return change(async () => void (await transfers.acceptTransfer(id)));
}
export async function cancelTransferAction(id: string, reason: string) {
  return change(async () => void (await transfers.callBackTransfer(id, reason)));
}

/* ---- alerts */
export async function handleAlertAction(id: string, note: string) {
  return change(async () => void (await alerts.acknowledgeAlert(id, note)));
}
export async function snoozeAlertAction(id: string, days: number) {
  return change(async () => void (await alerts.snoozeAlert(id, days)));
}
export async function refreshAlertsAction() {
  return change(async () => void (await alerts.refreshAlerts()));
}
export async function saveAlertRulesAction(input: Args<typeof alerts.updateAlertConfig>[0]) {
  return change(() => alerts.updateAlertConfig(input));
}

/* ---- what the pharmacy's till sold */
export async function voidSaleAction(id: string, reason: string) {
  return change(async () => void (await sales.voidSale(id, reason)));
}
export async function returnSaleAction(input: Args<typeof sales.createReturn>[0]) {
  return change(async () => { const { returnNumber, refundTotal } = await sales.createReturn(input); return { number: returnNumber, refund: refundTotal }; });
}
export async function offlineSaleAction(id: string, note: string, book: boolean) {
  return change(async () => {
    if (book) return (await offline.retryOfflineReviewAs(id, note)).saleNumber;
    await offline.closeOfflineReviewAs(id, note);
    return null;
  });
}
/** Sales from before the till: read and shown first, booked on a second press. */
export async function checkHistoryAction(body: FormData) {
  const read = await readFile(body, historyFileToCsv);
  if (!read.ok) return read;
  return attempt(async () => {
    // The rows themselves can be a year of sales. The screen shows a few of them, so a few are what it gets.
    const { validRows, ...preview } = await history.previewHistoryImport(read.data.csv);
    return { ...read.data, preview: { ...preview, sample: validRows.slice(0, 8) } };
  });
}
export async function importHistoryAction(csv: string, fileName: string) {
  return change(() => history.commitHistoryImport(csv, fileName));
}
export async function withdrawHistoryAction(id: string, reason: string) {
  if (!reason.trim()) return { ok: false as const, error: "errors.reason_required", code: "reason_required" };
  return change(async () => void (await history.withdrawImport(id, reason)));
}

/* ---- orders for doctors */
export async function addPanelEntryAction(raw: RawPanelInput) {
  return change(async () => { const entry = await panel.createPanelEntry(raw); return { number: entry.entryNumber, pending: entry.status === "pending" }; });
}
export async function findPanelItemsAction(text: string) {
  return attempt(() => panel.panelItemSearch(text));
}
export async function voidPanelEntryAction(id: string, reason: string) {
  return change(async () => void (await panel.voidPanelEntry(id, reason)));
}
export async function decidePanelEntryAction(id: string, decision: "approve" | "reject", note: string) {
  return change(async () => void (await panel.decidePanelEntry(id, decision, note)));
}
