import { redirect } from "next/navigation";

export default async function PausedOffersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect(`/${locale === "ar" ? "ar" : "en"}/prop-firms`);
}
