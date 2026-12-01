import assert from "node:assert/strict";
import test from "node:test";
import { getCustomerBulkEmail, getCustomerContacts } from "../src/lib/customerContacts.ts";

test("extracts email and normalizes formatted phone numbers", () => {
  assert.deepEqual(getCustomerContacts("Kontakt: meno+projekt@example.sk, +421 (904) 123-456"), {
    emails: ["meno+projekt@example.sk"],
    phones: ["+421904123456"],
  });
});

test("keeps distinct contacts and removes duplicate phone formats", () => {
  assert.deepEqual(getCustomerContacts("0904 123 456; 00421 905 123 456; 0904123456; a@example.sk; b@example.sk"), {
    emails: ["a@example.sk", "b@example.sk"],
    phones: ["0904123456", "+421905123456"],
  });
});

test("does not mistake email digits, dates or short numbers for phone numbers", () => {
  assert.deepEqual(getCustomerContacts("123456789@example.sk, 12.05.2026, linka 123"), {
    emails: ["123456789@example.sk"],
    phones: [],
  });
  assert.deepEqual(getCustomerContacts("Neuvedené"), { emails: [], phones: [] });
});

test("builds a Gmail draft with unique addresses only in BCC", () => {
  const result = getCustomerBulkEmail([
    { contact_details: "First@example.sk, other+tag@example.sk" },
    { contact_details: "first@example.sk" },
    { contact_details: "0904 123 456" },
  ]);
  assert.equal(result.count, 2);
  assert.equal(result.missing, 1);
  const url = new URL(result.url);
  assert.equal(url.origin + url.pathname, "https://mail.google.com/mail/");
  assert.equal(url.searchParams.get("view"), "cm");
  assert.equal(url.searchParams.get("bcc"), "first@example.sk,other+tag@example.sk");
  assert.equal(url.searchParams.has("to"), false);
  assert.equal(url.searchParams.has("cc"), false);
});

test("does not create a Gmail draft without email addresses", () => {
  assert.deepEqual(getCustomerBulkEmail([{ contact_details: "0904 123 456" }]), {
    url: null,
    count: 0,
    missing: 1,
  });
});
