import type { Metadata } from "next";
import { connection } from "next/server";
import BuildStamp from "@/components/BuildStamp";
import { releaseIdentity } from "@/lib/release";
import { isDemoSite } from "@/lib/demo-site";
import "./styles.css";
import "./triage.css";
import "./privacy.css";
import "./workflow.css";
import "./consultation.css";
import "./findings.css";
import "./clinical-terms.css";
import "./targeted-review.css";
import "./catalogue.css";
import "./service-points.css";
import "./service-validation.css";
import "./mobile.css";
import "./visit-summary.css";
import "./modern.css";
import "./mfa.css";
import "./branding.css";
import "./actions.css";
import "./worklists.css";
import "./theme.css";
import "./allergies.css";
import "./build-stamp.css";
import "./measured-vitals.css";
import "./registration.css";
import "./record-layout.css";
import "./public-entry.css";
import "./workflow-refinements.css";
import "./encounter-workspace.css";
import "./clinic-registry.css";
import "./care-schedules.css";
import "./child-welfare.css";
import "./invoice-discounts.css";
import "./today-queues.css";
import "./consultation-charge.css";
import "./anc.css";

export const metadata: Metadata = {
  title: "Mwein HMIS · Connected outpatient care",
  description: "One secure workspace for reception, consultation, diagnostics, pharmacy, billing and reporting.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  await connection();
  return (
    <html lang="en">
      <body>{isDemoSite() && <div className="demoSiteBanner" role="note">TEST SITE – made-up data only. Do not enter real patients.</div>}{children}<BuildStamp release={releaseIdentity()} /></body>
    </html>
  );
}
