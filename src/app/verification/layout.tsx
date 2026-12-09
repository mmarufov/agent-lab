import type { Metadata } from "next";
import { VerificationNav } from "@/components/verification/nav";
import "./verification.css";

export const metadata: Metadata = {
  title: "Verification · Agent Lab",
  description:
    "Run controlled tool failures, inspect the stored records, and verify repairs.",
};

export default function VerificationLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="vf-frame">
      <VerificationNav />
      <main id="main" className="vf-content">
        {children}
      </main>
    </div>
  );
}
