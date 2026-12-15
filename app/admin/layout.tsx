import "./staff.css";
import type { Metadata } from "next";
import "./admin.css";
import AdminEnhance from "./AdminEnhance.tsx";

export const metadata: Metadata = {
  title: "P5 Operations",
  // The admin panel must never be indexed.
  robots: { index: false, follow: false, nocache: true },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="admin-body staff-app">{children}<AdminEnhance /></div>;
}
