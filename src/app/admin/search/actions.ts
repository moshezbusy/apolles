"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { runAdminSearch } from "@/server/admin/own-search";
import { requireAdmin } from "@/server/auth/guards";
import { SearchInputInvalid, SearchRateLimited } from "@/server/search/errors";
import { supplierContextFrom } from "@/server/supplier-context";
import type { AdminSearchFormState, AdminSearchValues } from "./form-state";

// The admin's own search (owner decision 2026-12-14): every supplier asked on its own, nothing
// booked. The admin session is checked first; the search service checks every value again.
// The suppliers get the admin's IP and browser, as Rapid asks of every shopping call.
export async function adminSearchAction(_previous: AdminSearchFormState, formData: FormData): Promise<AdminSearchFormState> {
  const { userId } = await requireAdmin();
  const text = (key: keyof AdminSearchValues) => {
    const value = formData.get(key);
    return typeof value === "string" ? value.trim().slice(0, 200) : "";
  };
  const values: AdminSearchValues = {
    destinationId: text("destinationId"),
    propertyId: text("propertyId"),
    destinationLabel: text("destinationLabel"),
    checkin: text("checkin"),
    checkout: text("checkout"),
    adults: text("adults"),
    childAges: text("childAges"),
    countryCode: text("countryCode"),
    nationality: text("nationality"),
  };
  const fail = (message: string): AdminSearchFormState => ({ status: "error", message, values });
  if (!values.destinationId && !values.propertyId) return fail("Choose a destination or a hotel from the list.");
  const ages = values.childAges === "" ? [] : values.childAges.split(/[\s,]+/).filter(Boolean).map(Number);
  if (ages.some((age) => !Number.isInteger(age))) return fail("Children's ages: whole numbers from 0 to 17, with commas between them.");

  let id: string;
  try {
    ({ id } = await runAdminSearch(
      { userId, supplierContext: supplierContextFrom(await headers()) },
      {
        ...(values.propertyId ? { propertyId: values.propertyId } : { destinationId: values.destinationId }),
        checkin: values.checkin,
        checkout: values.checkout,
        adults: Number(values.adults),
        childAges: ages,
        countryCode: values.countryCode,
        nationality: values.nationality,
      },
    ));
  } catch (error) {
    if (error instanceof SearchInputInvalid || error instanceof SearchRateLimited) return fail(error.message);
    console.error(`admin search failed: ${error instanceof Error ? error.name : "Error"}`);
    return fail("The search could not be run. Try again in a few minutes.");
  }
  redirect(`/admin/search/${encodeURIComponent(id)}`);
}
