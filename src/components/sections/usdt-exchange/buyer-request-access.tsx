import { Link } from "@/i18n/navigation";
import { buttonVariants } from "@/components/ui/button";
import { BUYER_TRADES_HREF, type BuyerRequestBlock } from "@/lib/purchase-response";
import { MAX_BUYER_ACTIVE_REQUESTS } from "@/lib/requestable-listing";

export function BuyerRequestNotice({ block, isAr }: { block: BuyerRequestBlock; isAr: boolean }) {
  const hasMatch = block.reason === "same_seller";
  return (
    <div className="col-span-full grid gap-2 rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 text-sm text-amber-100">
      <p>{hasMatch
        ? (isAr ? "لديك طلب مفتوح مع هذا البائع. يُسمح بطلب واحد لكل بائع."
          : "You already have an open request with this seller. Only one request per seller is allowed.")
        : (isAr ? `لديك ${MAX_BUYER_ACTIVE_REQUESTS} طلبات مفتوحة. أكمل صفقة أو ألغِ طلبًا معلّقًا قبل إرسال طلب جديد.`
          : `You have ${MAX_BUYER_ACTIVE_REQUESTS} open requests. Finish a trade or cancel a pending request to open another.`)}</p>
      <Link href={block.href} className={buttonVariants({ variant: "exchange-secondary" })}>
        {block.href !== BUYER_TRADES_HREF
          ? (isAr ? "فتح الطلب الحالي" : "Open existing request")
          : (isAr ? "عرض مشترياتي" : "View my purchases")}
      </Link>
    </div>
  );
}

export function BuyerRequestSummary({ count, isAr }: { count: number; isAr: boolean }) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm">
      <div>
        <p aria-live="polite" className="font-semibold text-white">{isAr
          ? `${count} من ${MAX_BUYER_ACTIVE_REQUESTS} طلبات شراء مفتوحة`
          : `${count} of ${MAX_BUYER_ACTIVE_REQUESTS} purchase requests open`}</p>
        <p className="mt-1 text-[#D1D5DB]">{isAr
          ? "طلب واحد لكل بائع. تُحتسب عروض الأسعار المعلّقة والصفقات النشطة."
          : "One per seller. Pending price offers and active trades count toward your limit."}</p>
      </div>
      {count > 0 ? <Link className="inline-flex min-h-11 items-center text-[#A9D8F3] underline underline-offset-2" href={BUYER_TRADES_HREF}>
        {isAr ? "عرض طلبات الشراء المفتوحة" : "View open purchases"}
      </Link> : null}
    </div>
  );
}
