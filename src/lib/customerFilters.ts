import type { Customer, CustomerStatus } from "./types";

type CustomerFilters = {
  canViewAll: boolean;
  ownerId: string;
  userId: string | undefined;
  status: "ALL" | CustomerStatus;
  dateFrom: string;
  dateTo: string;
  search: string;
};

export function filterCustomers(customers: Customer[], filters: CustomerFilters): Customer[] {
  const query = filters.search.trim().toLocaleLowerCase("sk");
  return customers.filter((customer) =>
    (filters.canViewAll ? filters.ownerId === "ALL" || customer.salesperson_id === filters.ownerId : customer.salesperson_id === filters.userId)
    && (filters.status === "ALL" || customer.status === filters.status)
    && (!filters.dateFrom || customer.customer_date >= filters.dateFrom)
    && (!filters.dateTo || customer.customer_date <= filters.dateTo)
    && (!query || [
      customer.full_name,
      customer.location,
      customer.lead_source,
      customer.product,
      customer.contact_details,
    ].some((value) => value.toLocaleLowerCase("sk").includes(query))),
  );
}
