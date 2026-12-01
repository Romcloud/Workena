import assert from "node:assert/strict";
import test from "node:test";
import { filterCustomers } from "../src/lib/customerFilters.ts";
import { getCustomerBulkEmail } from "../src/lib/customerContacts.ts";

const customer = (id, customer_date, status, salesperson_id) => ({
  id, customer_date, status, salesperson_id, full_name: id, location: "", lead_source: "", product: "",
  contact_details: `${id}@example.sk`,
});
const customers = [
  customer("before", "2026-05-01", "NO_RESPONSE", "one"),
  customer("start", "2026-05-02", "NO_RESPONSE", "one"),
  customer("end", "2026-05-03", "NO_RESPONSE", "one"),
  customer("after", "2026-05-04", "NO_RESPONSE", "one"),
  customer("approved", "2026-05-02", "APPROVED", "one"),
  customer("other", "2026-05-02", "NO_RESPONSE", "two"),
];
const filters = {
  canViewAll: true, ownerId: "one", userId: "one", status: "NO_RESPONSE",
  dateFrom: "2026-05-02", dateTo: "2026-05-03", search: "",
};

test("bulk email respects the selected status, employee and inclusive dates", () => {
  const selected = filterCustomers(customers, filters);
  assert.deepEqual(selected.map((item) => item.id), ["start", "end"]);
  const url = new URL(getCustomerBulkEmail(selected).url);
  assert.equal(url.searchParams.get("bcc"), "start@example.sk,end@example.sk");
});

test("date bounds are optional and ordinary salespeople see only their own customers", () => {
  const selected = filterCustomers(customers, { ...filters, canViewAll: false, ownerId: "ALL", dateFrom: "", dateTo: "2026-05-02" });
  assert.deepEqual(selected.map((item) => item.id), ["before", "start"]);
  assert.deepEqual(filterCustomers(customers, { ...filters, dateFrom: "2026-05-04", dateTo: "" }).map((item) => item.id), ["after"]);
});

test("approved status and search narrow the selection and reversed dates select nothing", () => {
  const selected = filterCustomers(customers, { ...filters, status: "APPROVED", search: "APPROVED" });
  assert.deepEqual(selected.map((item) => item.id), ["approved"]);
  assert.deepEqual(filterCustomers(customers, { ...filters, dateFrom: "2026-05-03", dateTo: "2026-05-02" }), []);
});
