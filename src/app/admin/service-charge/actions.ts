"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/server/auth/guards";
import { setAgencyServiceCharge, setDefaultServiceCharge } from "@/server/service-charge";
import type { ServiceChargeFormState } from "./form-state";

// Apolles' service charge (plan 2026-12-25). The admin session is checked first; the service
// checks every value again (nothing from the browser is trusted) and writes an audit row.

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function setDefaultServiceChargeAction(_previous: ServiceChargeFormState, formData: FormData): Promise<ServiceChargeFormState> {
  const { userId } = await requireAdmin();
  const result = await setDefaultServiceCharge(userId, { type: text(formData, "type"), value: text(formData, "value") });
  if (!result.ok) return { status: "error", message: result.error };
  revalidatePath("/admin/service-charge", "page");
  return { status: "success", message: "Saved. New searches and price checks use it from now on." };
}

export async function setAgencyServiceChargeAction(_previous: ServiceChargeFormState, formData: FormData): Promise<ServiceChargeFormState> {
  const { userId } = await requireAdmin();
  const agencyId = text(formData, "agencyId");
  const result = await setAgencyServiceCharge(userId, agencyId, { type: text(formData, "type"), value: text(formData, "value") });
  if (!result.ok) return { status: "error", message: result.error };
  revalidatePath("/admin/service-charge", "page");
  revalidatePath("/admin/agencies/[id]/wallet", "page");
  return { status: "success", message: "Saved. New searches and price checks of this agency use it from now on." };
}
