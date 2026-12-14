"use client";

import { useTradeRoomLocale } from "@/components/sections/trade-room/trade-room-locale";

import { roomText } from "@/lib/trade-room-copy";

import { useEffect, useId, useRef, useState } from "react";
import { Map, MapPin, LocateFixed, LoaderCircle } from "lucide-react";
import { parseTradeChatLocation, type TradeChatLocation } from "@alpha-traders/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TradeLocationCard } from "./trade-location-card";
import { TradeLocationMap } from "./trade-location-map";

export function TradeLocationComposer({ isAr, disabled, onSend }: {
  isAr: boolean; disabled: boolean; onSend: (location: TradeChatLocation) => Promise<boolean>;
}) {
  const roomLocale = useTradeRoomLocale(isAr ? "ar" : "en");
  const [open, setOpen] = useState(false);
  const [candidate, setCandidate] = useState<TradeChatLocation>();
  const [mapOpen, setMapOpen] = useState(false);
  const [mapRevision, setMapRevision] = useState(0);
  const [locating, setLocating] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const action = useRef(0);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const toggle = useRef<HTMLButtonElement>(null);
  const sectionId = useId();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; action.current += 1; }; }, []);
  const reset = () => {
    action.current += 1; setOpen(false); setCandidate(undefined); setMapOpen(false);
    setLocating(false); setError(undefined); setLatitude(""); setLongitude("");
    setReloadRequired(false); toggle.current?.focus();
  };
  const select = (point: TradeChatLocation, resetMap = true) => {
    if (disabled || sending || inFlight.current) return;
    action.current += 1; setLocating(false); setError(undefined);
    setCandidate(parseTradeChatLocation(point));
    if (resetMap) setMapRevision(value => value + 1);
  };
  const editCoordinate = (axis: "latitude" | "longitude", value: string) => {
    action.current += 1;
    setLocating(false);
    setCandidate(undefined);
    setError(undefined);
    if (axis === "latitude") setLatitude(value);
    else setLongitude(value);
  };
  const locate = () => {
    if (disabled || locating || sending) return;
    setError(undefined); setReloadRequired(false);
    const policy = (document as Document & { permissionsPolicy?: { allowsFeature: (name: string) => boolean }; featurePolicy?: { allowsFeature: (name: string) => boolean } });
    if ((policy.permissionsPolicy ?? policy.featurePolicy)?.allowsFeature("geolocation") === false) {
      setReloadRequired(true);
      setError(roomText(roomLocale, isAr ? "هذه الصفحة المفتوحة لا تسمح بتحديد الموقع. أعد تحميل الغرفة لتفعيل الإذن أو اختر نقطة لقاء بدون GPS." : "This open document blocks location access. Reload the room to enable permission, or choose a meeting point without GPS.", "This open document blocks location access. Reload the room to enable permission, or choose a meeting point without GPS."));
      return;
    }
    if (!window.isSecureContext || !navigator.geolocation) {
      setError(roomText(roomLocale, isAr ? "تحديد الموقع غير متاح في هذا المتصفح. اختر نقطة لقاء على الخريطة." : "Location access is unavailable in this browser. Choose a meeting point on the map.", "Location access is unavailable in this browser. Choose a meeting point on the map.")); return;
    }
    const token = ++action.current; setLocating(true); setCandidate(undefined);
    // A single explicit request, never watchPosition and never an effect on page load.
    navigator.geolocation.getCurrentPosition(position => {
      if (!mounted.current || token !== action.current) return;
      setLocating(false);
      try { setCandidate(parseTradeChatLocation({ version: 1, latitude: position.coords.latitude, longitude: position.coords.longitude, source: "current", accuracyMeters: position.coords.accuracy })); setMapRevision(value => value + 1); }
      catch { setError(roomText(roomLocale, isAr ? "تعذر الحصول على موقع صالح. اختر نقطة اللقاء يدويًا." : "A valid location could not be obtained. Choose the meeting point manually.", "A valid location could not be obtained. Choose the meeting point manually.")); }
    }, failure => {
      if (!mounted.current || token !== action.current) return;
      setLocating(false);
      setError(failure.code === 1
        ? (roomText(roomLocale, isAr ? "إذن الموقع مرفوض. اسمح به من إعدادات المتصفح أو اختر نقطة لقاء على الخريطة." : "Location permission was denied. Allow it in browser settings or choose a point on the map.", "Location permission was denied. Allow it in browser settings or choose a point on the map."))
        : failure.code === 3
          ? (roomText(roomLocale, isAr ? "تحديد الموقع أخذ وقتًا طويلًا. حاول مرة أخرى أو اختر نقطة اللقاء على الخريطة." : "Location access timed out. Retry or choose a meeting point on the map.", "Location access timed out. Retry or choose a meeting point on the map."))
          : (roomText(roomLocale, isAr ? "موقع الجهاز غير متاح الآن. اختر نقطة اللقاء على الخريطة." : "Your device location is unavailable. Choose the meeting point on the map.", "Your device location is unavailable. Choose the meeting point on the map.")));
    }, { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 });
  };
  const confirm = async () => {
    if (!candidate || disabled || inFlight.current || locating) return;
    inFlight.current = true; setSending(true); setError(undefined);
    try {
      const confirmed = await onSend(candidate);
      if (!mounted.current) return;
      if (confirmed) { reset(); setSent(true); }
      else setError(roomText(roomLocale, isAr ? "لم نتأكد من الإرسال. الموقع محفوظ هنا للمحاولة مجددًا، بدون إنشاء رسالة مكررة." : "Delivery was not confirmed. Your location stays here for a safe retry without a duplicate message.", "Delivery was not confirmed. Your location stays here for a safe retry without a duplicate message."));
    } catch {
      if (mounted.current) setError(roomText(roomLocale, isAr ? "تعذر إرسال الموقع. حاول مرة أخرى." : "The location could not be sent. Please retry.", "The location could not be sent. Please retry."));
    } finally { inFlight.current = false; if (mounted.current) setSending(false); }
  };
  return <div data-testid="trade-location-composer" className="space-y-2" dir={roomLocale === "en" ? "ltr" : "rtl"}>
    <Button className="h-11 min-h-11 w-full justify-center rounded-xl px-3 [&>span]:inline-flex [&>span]:items-center [&>span]:gap-2" ref={toggle} aria-label={roomText(roomLocale, isAr ? "إرسال موقع اللقاء" : "Share meeting location", "Share meeting location")} type="button" variant="exchange-secondary" size="sm" disabled={disabled || sending} aria-expanded={open} aria-controls={sectionId}
      onClick={() => { setSent(false); if (open) reset(); else setOpen(true); }}><MapPin className="h-4 w-4" aria-hidden="true" />{roomLocale === "he" ? "מיקום" : isAr ? "الموقع" : "Location"}</Button>
    {sent ? <p role="status" className="text-sm leading-6 text-emerald-300">{roomText(roomLocale, isAr ? "تم إرسال الموقع داخل الشات. الطرف الثاني بقدر يفتح Waze أو Google Maps للوصول." : "Location sent in the chat. The other person can open Waze or Google Maps for directions.", "Location sent in the chat. The other person can open Waze or Google Maps for directions.")}</p> : null}
    {open ? <section id={sectionId} aria-label={roomText(roomLocale, isAr ? "مشاركة موقع للقاء وجهًا لوجه" : "Share a Face-to-Face meeting location", "Share a Face-to-Face meeting location")} className="space-y-3 rounded-xl border border-[#C9A227]/30 bg-black/30 p-3">
      <p className="text-xs text-gray-300">{roomLocale === "he" ? "אפשר לשתף את המיקום הנוכחי או לבחור נקודת מפגש. הצד השני יוכל לפתוח אותה ב־Waze." : isAr ? "ابعث موقعك أو اختَر نقطة لقاء. الطرف الثاني بيفتحها مباشرةً في Waze." : "Share your location or pick a meeting point. The other person can open it in Waze."}</p>
      <p className="text-xs font-semibold leading-6 text-[#E8C766]">{roomText(roomLocale, isAr ? "١. اختَر الموقع · ٢. راجع المعاينة · ٣. أكّد الإرسال" : "1. Choose location · 2. Check preview · 3. Confirm send", "1. Choose location · 2. Check preview · 3. Confirm send")}</p>
      <p className="text-sm leading-6">{roomText(roomLocale, isAr ? "اختَر مكانًا عامًا مناسبًا للقاء. الموقع يُرسل داخل هذه الصفقة فقط بعد تأكيدك، ويمكن لإدارة المنصة الاطلاع عليه. مش تتبّع مباشر." : "Choose a suitable public meeting place. Location is sent only in this trade after you confirm; authorized platform staff can also access it. This is not live tracking.", "Choose a suitable public meeting place. Location is sent only in this trade after you confirm; authorized platform staff can also access it. This is not live tracking.")}</p>
      <div className="flex flex-wrap gap-2 [&>button>span]:inline-flex [&>button>span]:items-center [&>button>span]:gap-2">
        <Button type="button" variant="exchange-secondary" size="sm" disabled={disabled || locating || sending} onClick={locate}>{locating ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LocateFixed className="h-4 w-4" aria-hidden="true" />}{roomText(roomLocale, isAr ? "تحديد موقعي الحالي" : "Use my current location", "Use my current location")}</Button>
        <Button type="button" variant="exchange-secondary" size="sm" aria-expanded={mapOpen} disabled={disabled || sending} onClick={() => { action.current += 1; setLocating(false); setMapOpen(value => !value); }}><Map className="h-4 w-4" aria-hidden="true" />{roomText(roomLocale, isAr ? "اختيار نقطة على الخريطة" : "Choose on map", "Choose on map")}</Button>
      </div>
      <p className="text-xs leading-5 text-gray-400">{roomText(roomLocale, isAr ? "فتح الخريطة يحمّل الخرائط من OpenStreetMap. فتح الملاحة يشارك الوجهة مع تطبيق الخرائط المختار." : "Opening the picker loads maps from OpenStreetMap. Opening navigation shares the destination with the selected map provider.", "Opening the picker loads maps from OpenStreetMap. Opening navigation shares the destination with the selected map provider.")}</p>
      {mapOpen ? <TradeLocationMap key={mapRevision} initial={candidate} isAr={isAr} onSelect={point => select(point, false)} disabled={disabled || sending || locating} /> : null}
      <details className="rounded-lg border border-white/10 p-2"><summary className="min-h-11 cursor-pointer text-xs">{roomText(roomLocale, isAr ? "بديل: إدخال إحداثيات نقطة لقاء" : "Alternative: enter meeting coordinates", "Alternative: enter meeting coordinates")}</summary>
        <div className="mt-2 space-y-2"><label className="block text-xs">{roomText(roomLocale, isAr ? "خط العرض" : "Latitude", "Latitude")}<Input dir="ltr" inputMode="decimal" value={latitude} disabled={sending || disabled} onChange={event => editCoordinate("latitude", event.target.value)} placeholder="32.123456" /></label>
          <label className="block text-xs">{roomText(roomLocale, isAr ? "خط الطول" : "Longitude", "Longitude")}<Input dir="ltr" inputMode="decimal" value={longitude} disabled={sending || disabled} onChange={event => editCoordinate("longitude", event.target.value)} placeholder="35.123456" /></label>
          <Button type="button" size="sm" variant="exchange-secondary" disabled={sending || disabled} onClick={() => {
            try { if (!latitude.trim() || !longitude.trim() || !/^-?\d+(?:\.\d+)?$/.test(latitude.trim()) || !/^-?\d+(?:\.\d+)?$/.test(longitude.trim())) throw new Error();
              select(parseTradeChatLocation({ version: 1, latitude: Number(latitude), longitude: Number(longitude), source: "meeting_point" }));
            } catch { setError(roomText(roomLocale, isAr ? "أدخل إحداثيات صحيحة، وليس رقم هاتف أو رابطًا." : "Enter valid coordinates, not a phone number or link.", "Enter valid coordinates, not a phone number or link.")); }
          }}>{roomText(roomLocale, isAr ? "معاينة نقطة اللقاء" : "Preview meeting point", "Preview meeting point")}</Button>
        </div>
      </details>
      {locating ? <p role="status" className="text-xs">{roomText(roomLocale, isAr ? "جاري تحديد الموقع… لم يتم إرسال أي شيء." : "Finding your location… Nothing has been sent.", "Finding your location… Nothing has been sent.")}</p> : null}
      {candidate ? <><p className="text-xs font-semibold text-amber-200">{roomText(roomLocale, isAr ? "معاينة فقط — لم يتم الإرسال" : "Preview only — not sent", "Preview only — not sent")}</p><TradeLocationCard location={candidate} isAr={isAr} preview />
        {candidate.accuracyMeters !== undefined && candidate.accuracyMeters > 100 ? <p role="status" className="text-xs text-amber-200">{roomText(roomLocale, isAr ? "دقة الموقع منخفضة. تأكد من نقطة اللقاء أو عدّلها على الخريطة قبل الإرسال." : "Location accuracy is low. Check or adjust the meeting point on the map before sending.", "Location accuracy is low. Check or adjust the meeting point on the map before sending.")}</p> : null}</> : null}
      {error ? <p role="alert" className="text-sm leading-6 text-red-200">{error}</p> : null}
      {reloadRequired ? <Button type="button" variant="exchange-secondary" size="sm" onClick={() => window.location.reload()}>{roomText(roomLocale, isAr ? "إعادة تحميل الغرفة (يُمسح النص غير المرسل)" : "Reload room (unsent text will be cleared)", "Reload room (unsent text will be cleared)")}</Button> : null}
      <div className="flex flex-wrap gap-2"><Button variant="exchange" type="button" disabled={!candidate || disabled || locating || sending} onClick={() => void confirm()}>{sending ? (roomText(roomLocale, isAr ? "جاري الإرسال…" : "Sending…", "Sending…")) : (roomText(roomLocale, isAr ? "تأكيد وإرسال الموقع" : "Confirm and send location", "Confirm and send location"))}</Button>
        <Button type="button" variant="exchange-secondary" disabled={sending} onClick={reset}>{roomText(roomLocale, isAr ? "إلغاء" : "Cancel", "Cancel")}</Button></div>
    </section> : null}
  </div>;
}
