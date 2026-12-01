export function getCustomerContacts(details: string): { emails: string[]; phones: string[] } {
  const emails = [...new Set(details.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [])];
  const withoutEmails = details.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ");
  const candidates = withoutEmails.match(/(?<![\p{L}\p{N}@+])\+?\d(?:[\d \t()-]*\d)?(?![\p{L}\p{N}@])/gu) ?? [];
  const phones = candidates.flatMap((candidate) => {
    const digits = candidate.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) return [];
    return [candidate.startsWith("+") ? `+${digits}` : digits.startsWith("00") ? `+${digits.slice(2)}` : digits];
  });
  return { emails, phones: [...new Set(phones)] };
}

export function getCustomerBulkEmail(customers: { contact_details: string }[]): { url: string | null; count: number; missing: number } {
  const emails = new Map<string, string>();
  let missing = 0;
  for (const customer of customers) {
    const addresses = getCustomerContacts(customer.contact_details).emails;
    if (addresses.length === 0) missing += 1;
    for (const email of addresses) emails.set(email.toLowerCase(), email);
  }
  if (emails.size === 0) return { url: null, count: 0, missing };
  const params = new URLSearchParams({ view: "cm", fs: "1", bcc: [...emails.values()].join(",") });
  return { url: `https://mail.google.com/mail/?${params}`, count: emails.size, missing };
}
