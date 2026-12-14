import { isMonth, isStatementSupplier, reconciliationCsv } from "@/server/admin/reconciliation";
import { requireAdmin } from "@/server/auth/guards";

// "Download CSV" of the monthly reconciliation: every row, the lines not found and the totals.
export async function GET(request: Request): Promise<Response> {
  await requireAdmin();
  const url = new URL(request.url);
  const month = url.searchParams.get("month");
  const supplier = url.searchParams.get("supplier");
  if (!isMonth(month) || !isStatementSupplier(supplier)) return new Response("Choose the month and the supplier.", { status: 400 });
  return new Response(await reconciliationCsv(month, supplier), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="apolles-reconciliation-${supplier}-${month}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
