import { notFound } from "next/navigation";
import { getCurrentSessionUserForAuthorization } from "@/lib/auth";
import { intelligenceOwner } from "@/lib/intelligence/access";
import Dashboard from "@/components/intelligence/dashboard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Alpha Intelligence Pro", robots: { index: false, follow: false } };

export default async function IntelligencePage() {
  if (process.env.ALPHA_INTELLIGENCE_ENABLED !== "true" || !intelligenceOwner(await getCurrentSessionUserForAuthorization())) notFound();
  return <Dashboard />;
}
