"use server";

import { revalidatePath } from "next/cache";
import { formatUsd } from "@/lib/money";
import { MAX_FILE_BYTES, SUPPLIER_NAMES, isMonth, isStatementSupplier, parseStatementCsv, saveStatement } from "@/server/admin/reconciliation";
import { requireAdmin } from "@/server/auth/guards";
import type { ReconciliationFormState } from "./form-state";

// Upload of the supplier's monthly file (owner decision 2026-12-14). The admin session is checked
// first; the file is read and checked here on the server (nothing from the browser is trusted),
// and saved only when every line is right. Next refuses a request body over 1 MB before this runs.
export async function uploadStatementAction(_previous: ReconciliationFormState, formData: FormData): Promise<ReconciliationFormState> {
  const { userId } = await requireAdmin();
  const month = formData.get("month");
  const supplier = formData.get("supplier");
  if (!isMonth(month) || !isStatementSupplier(supplier)) return { status: "error", message: "Choose the month and the supplier." };
  const file = formData.get("file");
  if (!(file instanceof Blob) || file.size === 0) return { status: "error", message: "Choose the CSV file." };
  if (file.size > MAX_FILE_BYTES) return { status: "error", message: "The file is larger than 1 MB." };

  const parsed = parseStatementCsv(new TextDecoder("utf-8").decode(await file.arrayBuffer()));
  if (!parsed.ok) return { status: "error", message: "The file was not saved.", errors: parsed.errors };
  const fileName = file instanceof File ? file.name : "statement.csv";
  let saved: Awaited<ReturnType<typeof saveStatement>>;
  try {
    saved = await saveStatement(userId, { month, supplier, fileName, lines: parsed.lines });
  } catch (error) {
    // Two uploads for the same month and supplier at the same moment: one is saved, this one not.
    if ((error as { code?: string }).code === "P2002") return { status: "error", message: "Another file for this month and supplier was saved at the same moment. Check the page and upload again if needed." };
    throw error;
  }
  revalidatePath("/admin/reconciliation", "page");
  const lines = `${saved.lines} ${saved.lines === 1 ? "line" : "lines"}`;
  return {
    status: "success",
    message: `${saved.replaced ? "Replaced the earlier file with" : "Saved"} ${fileName.replace(/[^\w .()-]/g, "_").slice(0, 120)} for ${SUPPLIER_NAMES[supplier]}, ${month}: ${lines}, ${saved.matched} matched to a booking, total ${formatUsd(saved.totalMinor)}.`,
  };
}
