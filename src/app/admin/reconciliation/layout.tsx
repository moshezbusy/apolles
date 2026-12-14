import { AdminHeader } from "@/components/AdminHeader";
import { countsForAdminHeader } from "@/server/admin/header";

// Shell of the admin reconciliation page: the header only. The page calls requireAdmin() itself.
export default async function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AdminHeader active="reconciliation" counts={await countsForAdminHeader()} />
      {children}
    </>
  );
}
