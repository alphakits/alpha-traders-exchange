"use client";
import { AccountSessionsPanel } from "@/components/settings/account-sessions-panel";
import { WiseAccountsPanel } from "@/components/settings/wise-accounts-panel";

import { brandText } from "@/components/ui/currency-text";

import { ActionFeedback, useActionFeedbackState } from "@/components/ui/action-feedback";
import { useEffect, useRef, useState } from "react";
import { Link } from "@/i18n/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getIsraeliBankDisplayName, getIsraeliBankOptions } from "@/lib/israeli-banks";
import { PhoneVerificationChannelPicker } from "@/components/auth/phone-verification-channel-picker";
import type { PhoneVerificationChannel, PhoneVerificationChannels } from "@/lib/phone-verification-channel";
import { normalizePhoneVerificationCodeInput } from "@/lib/phone-verification-code";
import { useOptionalCanonicalSession } from "@/components/auth/canonical-session-provider";
import { getInterfaceAccess } from "@alpha-traders/contracts";
import { ClientRequestTimeoutError, fetchClientJson, runClientRequest } from "@/lib/client-request-deadline";

type Tab = "profile" | "security" | "notifications" | "privacy" | "account";

const PRIVACY_KEYS = [
  "public_profile",
  "show_trade_stats",
  "show_last_active",
  "allow_messages",
  "search_visibility",
  "show_phone",
  "show_email",
] as const;

type PrivacyKey = (typeof PRIVACY_KEYS)[number];

type PrivacyPrefs = Record<PrivacyKey, boolean>;

type WhatsAppChannelState = {
  tradeUpdates: boolean;
  chatMessages: boolean;
  consented: boolean;
  consentVersion: string;
  consentText?: string;
  available: boolean;
  sendingEnabled: boolean;
  status: "ready" | "blocked_by_policy" | "awaiting_meta_approval" | "not_configured" | "feature_disabled" | "storage_unavailable";
};

const DEFAULT_WHATSAPP_CHANNEL: WhatsAppChannelState = {
  tradeUpdates: false,
  chatMessages: false,
  consented: false,
  consentVersion: "2026-09-12.v1",
  available: false,
  sendingEnabled: false,
  status: "feature_disabled",
};

function whatsAppAvailabilityMessage(status: WhatsAppChannelState["status"], isAr: boolean) {
  if (status === "blocked_by_policy") {
    return isAr
      ? "سياسة WhatsApp لا تسمح بتنبيهات تداول العملات. استخدم إشعارات المتصفح لمتابعة صفقاتك."
      : "WhatsApp policy does not allow currency-trade alerts. Use browser alerts to follow your trades.";
  }
  if (status === "awaiting_meta_approval") {
    return isAr ? "بانتظار موافقة Meta قبل التفعيل." : "Waiting for Meta approval before activation.";
  }
  if (status === "not_configured") {
    return isAr ? "اتصال WhatsApp غير مكتمل الإعداد بعد." : "The WhatsApp connection is not configured yet.";
  }
  if (status === "storage_unavailable") {
    return isAr ? "إعدادات WhatsApp غير متاحة مؤقتًا." : "WhatsApp settings are temporarily unavailable.";
  }
  if (status === "feature_disabled") {
    return isAr ? "إشعارات WhatsApp غير متاحة بعد." : "WhatsApp notifications are not available yet.";
  }
  return isAr
    ? "تنبيهات خاصة وآمنة تفتح التفاصيل داخل Alpha Traders."
    : "Private, professional alerts that open details inside Alpha Traders.";
}

type DiscordConnection = {
  discordUserId: string;
  username: string;
  globalName: string | null;
  linkedAt: string;
  lastSyncedAt: string | null;
};

function isDiscordIdentity(value: unknown): value is { connection: DiscordConnection | null } {
  if (typeof value !== "object" || value === null || !("connection" in value)) return false;
  const connection = value.connection;
  if (connection === null) return true;
  return typeof connection === "object"
    && "discordUserId" in connection && typeof connection.discordUserId === "string" && connection.discordUserId.length > 0
    && "username" in connection && typeof connection.username === "string" && connection.username.length > 0
    && "globalName" in connection && (connection.globalName === null || typeof connection.globalName === "string")
    && "linkedAt" in connection && typeof connection.linkedAt === "string"
    && "lastSyncedAt" in connection && (connection.lastSyncedAt === null || typeof connection.lastSyncedAt === "string");
}

type SellerBankAccount = {
  id: string;
  accountHolderName: string;
  bankName: string;
  branchNumber: string;
  accountLast4: string;
  maskedAccountNumber?: string;
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
};

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function isSellerBankAccount(value: unknown): value is SellerBankAccount {
  const account = recordValue(value);
  return Boolean(account && ["id", "accountHolderName", "bankName", "branchNumber", "accountLast4"].every(key => typeof account[key] === "string" && account[key] !== "")
    && typeof account.isDefault === "boolean"
    && (account.maskedAccountNumber === undefined || typeof account.maskedAccountNumber === "string"));
}

function bankAccountsFromPayload(value: unknown): SellerBankAccount[] | null {
  const accounts = recordValue(value)?.bankAccounts;
  if (!Array.isArray(accounts) || !accounts.every(isSellerBankAccount)) return null;
  return new Set(accounts.map(account => account.id)).size === accounts.length ? accounts : null;
}

function whatsAppFromPayload(value: unknown): WhatsAppChannelState | null {
  const channel = recordValue(recordValue(value)?.whatsapp);
  if (!channel || !["tradeUpdates", "chatMessages", "consented", "available", "sendingEnabled"].every(key => typeof channel[key] === "boolean")
    || typeof channel.consentVersion !== "string" || !channel.consentVersion
    || !["ready", "blocked_by_policy", "awaiting_meta_approval", "not_configured", "feature_disabled", "storage_unavailable"].includes(String(channel.status))) return null;
  return {
    tradeUpdates: channel.tradeUpdates as boolean, chatMessages: channel.chatMessages as boolean,
    consented: channel.consented as boolean, available: channel.available as boolean, sendingEnabled: channel.sendingEnabled as boolean,
    consentVersion: channel.consentVersion, status: channel.status as WhatsAppChannelState["status"],
    ...(typeof channel.consentText === "string" ? { consentText: channel.consentText } : {}),
  };
}

function defaultPrivacy(): PrivacyPrefs {
  return {
    public_profile: true,
    show_trade_stats: true,
    show_last_active: true,
    allow_messages: true,
    search_visibility: true,
    show_phone: false,
    show_email: false,
  };
}

type NotificationChannels = { inApp: boolean; email: boolean; sms: boolean };
type PreferenceStatus = "loading" | "ready" | "unavailable";

function privacyFromProfile(value: unknown): PrivacyPrefs | null {
  if (!value || typeof value !== "object") return null;
  const profile = value as Record<string, unknown>;
  if (!["isProfileHidden", "showTradeStats", "showLastActive", "allowDirectMessages", "allowProfileSearch"].every(key => typeof profile[key] === "boolean")) return null;
  return {
    public_profile: !profile.isProfileHidden,
    show_trade_stats: profile.showTradeStats as boolean,
    show_last_active: profile.showLastActive as boolean,
    allow_messages: profile.allowDirectMessages as boolean,
    search_visibility: profile.allowProfileSearch as boolean,
    show_phone: false,
    show_email: false,
  };
}

function channelsFromPayload(value: unknown): NotificationChannels | null {
  if (!value || typeof value !== "object" || !("preferences" in value)) return null;
  const preferences = value.preferences;
  if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) return null;
  const channels = preferences as Record<string, unknown>;
  if (!["inApp", "email", "sms"].every(key => typeof channels[key] === "boolean")) return null;
  return { inApp: channels.inApp as boolean, email: channels.email as boolean, sms: channels.sms as boolean };
}

const PRIVACY_FIELDS: Record<PrivacyKey, string> = {
  public_profile: "isProfileHidden", show_trade_stats: "showTradeStats", show_last_active: "showLastActive",
  allow_messages: "allowDirectMessages", search_visibility: "allowProfileSearch", show_phone: "showPhonePublic", show_email: "showEmailPublic",
};

function PillToggle({ label, checked, disabled = false, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      aria-disabled={disabled}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-[#C9A227] focus:ring-offset-2 focus:ring-offset-[#0B0B0B] ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"} ${checked ? "bg-[#C9A227]" : "bg-white/10"}`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-lg transition-transform duration-200 ${checked ? "ltr:translate-x-5 rtl:-translate-x-5" : "translate-x-0"}`}
      />
    </button>
  );
}

type AccountSettingsPanelProps = {
  locale: "ar" | "en";
  phoneVerificationEnabled: boolean;
  phoneVerificationChannels?: PhoneVerificationChannels;
  smsDeliveryEnabled?: boolean;
  initialTab?: Tab;
  initialSellerBankAccess?: boolean;
};

export function AccountSettingsPanel(props: AccountSettingsPanelProps) {
  const session = useOptionalCanonicalSession();
  // A replacement account must never inherit pending reads, writes or choices.
  return <AccountSettingsContent key={session?.user?.id ?? "unscoped"} {...props} />;
}

function AccountSettingsContent({
  locale,
  phoneVerificationEnabled,
  phoneVerificationChannels,
  smsDeliveryEnabled = false,
  initialTab,
  initialSellerBankAccess,
}: AccountSettingsPanelProps) {
  const isAr = locale === "ar";
  const canonicalSession = useOptionalCanonicalSession();
  const interfaceAccess = getInterfaceAccess(canonicalSession?.user);
  const canonicalUserId = canonicalSession?.user?.id;
  // Authorization was computed by the server; current role changes can revoke its UI.
  const canManageSellerBankAccounts = initialSellerBankAccess === true
    && (!canonicalSession || interfaceAccess.sellerWorkspace || interfaceAccess.administration);
  const [activeTab, setActiveTab] = useState<Tab>(initialTab ?? "security");
  useEffect(() => { if (initialTab) setActiveTab(initialTab); }, [initialTab]);
  const [userId, setUserId] = useState<string | null>(null);
  const settingsActorId = canonicalUserId ?? userId;
  const [notifChannels, setNotifChannels] = useState({ inApp: true, email: false, sms: false });
  const [whatsappChannel, setWhatsappChannel] = useState<WhatsAppChannelState>(DEFAULT_WHATSAPP_CHANNEL);
  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [whatsappStatus, setWhatsappStatus] = useState<PreferenceStatus>("loading");
  const whatsappActionRef = useRef<AbortController | null>(null);
  const [whatsappMessage, setWhatsappMessage, whatsappMessageFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [phoneCode, setPhoneCode] = useState("");
  const [phoneChannel, setPhoneChannel] = useState<PhoneVerificationChannel>("sms");
  const [phoneBusy, setPhoneBusy] = useState<"send" | "verify" | null>(null);
  const phoneBusyRef = useRef(false);
  const phoneActionRef = useRef<AbortController | null>(null);
  const [phoneStatus, setPhoneStatus] = useState<PreferenceStatus>("loading");
  const [verifiedPhoneMasked, setVerifiedPhoneMasked] = useState<string | null>(null);
  const phoneRecoveryRef = useRef(false);
  const [phoneSentTo, setPhoneSentTo] = useState<string | null>(null);
  const [phoneCooldown, setPhoneCooldown] = useState(0);
  useEffect(() => {
    if (phoneCooldown <= 0) return;
    const timer = window.setTimeout(() => setPhoneCooldown(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [phoneCooldown]);
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [phoneVerificationEditing, setPhoneVerificationEditing] = useState(false);
  const [phoneMessage, setPhoneMessage, phoneMessageFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [channelStatus, setChannelStatus] = useState<PreferenceStatus>("loading");
  const [channelReadRevision, setChannelReadRevision] = useState(0);
  const [channelBusy, setChannelBusy] = useState(false);
  const [channelMessage, setChannelMessage, channelFeedbackKey] = useActionFeedbackState<string | null>(null);
  const channelBusyRef = useRef(false);
  const [privacyStatus, setPrivacyStatus] = useState<PreferenceStatus>("loading");
  const [privacyReadRevision, setPrivacyReadRevision] = useState(0);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const privacyBusyRef = useRef(false);
  const [privacyPrefs, setPrivacyPrefs] = useState<PrivacyPrefs>(defaultPrivacy());
  const [privacyMessage, setPrivacyMessage, privacyMessageFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [discordConnection, setDiscordConnection] = useState<DiscordConnection | null>(null);
  const [discordStatus, setDiscordStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [discordStatusRevision, setDiscordStatusRevision] = useState(0);
  const [discordNeedsVerification, setDiscordNeedsVerification] = useState(false);
  const [discordBusy, setDiscordBusy] = useState(false);
  const discordActionRef = useRef<AbortController | null>(null);
  const [discordMessage, setDiscordMessage, discordMessageFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [showDiscordUnlink, setShowDiscordUnlink] = useState(false);
  const [bankAccounts, setBankAccounts] = useState<SellerBankAccount[]>([]);
  const [bankStatus, setBankStatus] = useState<PreferenceStatus>("loading");
  const [bankReadRevision, setBankReadRevision] = useState(0);
  const bankActionRef = useRef<AbortController | null>(null);
  const [bankAccountsBusy, setBankAccountsBusy] = useState(false);
  const [bankAccountsMessage, setBankAccountsMessage, bankAccountsMessageFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [editingBankAccountId, setEditingBankAccountId] = useState<string | null>(null);
  const [bankForm, setBankForm] = useState({
    accountHolderName: "",
    bankName: "",
    branchNumber: "",
    accountNumber: "",
    isDefault: false,
  });
  const privacySaveAbortRef = useRef<AbortController | null>(null);
  const channelSaveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setPrivacyStatus("loading");
    setPrivacyMessage(null);
    void (async () => {
      try {
        const { response, payload } = await fetchClientJson<{ profile?: Record<string, unknown> }>("/api/auth/profile", {
          cache: "no-store", signal: controller.signal,
          ...(canonicalUserId ? { headers: { "x-alpha-expected-user-id": canonicalUserId } } : {}),
        });
        if (controller.signal.aborted) return;
        const profile = payload?.profile;
        const id = profile?.id;
        if (!response.ok || typeof id !== "string" || !id || (canonicalUserId && canonicalUserId !== id)) throw new Error("Profile unavailable");
        setUserId(id);
        const privacy = privacyFromProfile(profile);
        if (privacy) { setPrivacyPrefs(privacy); setPrivacyStatus("ready"); }
        else setPrivacyStatus("unavailable");
        if (window.location.hash === "#seller-bank-accounts") setActiveTab("profile");
      } catch {
        if (!controller.signal.aborted) setPrivacyStatus("unavailable");
      }
    })();
    return () => controller.abort();
  }, [canonicalUserId, privacyReadRevision, setPrivacyMessage]);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("discord");
    if (result) {
      setActiveTab("account");
      const messages: Record<string, { en: string; ar: string }> = {
        linked: {
          en: "Discord connected. Seller roles will synchronize in the background.",
          ar: "تم ربط Discord. ستتم مزامنة أدوار البائع في الخلفية.",
        },
        already_linked: {
          en: "That Discord account is already connected to another Alpha Traders account.",
          ar: "حساب Discord هذا مرتبط بالفعل بحساب Alpha Traders آخر.",
        },
        auth_required: {
          en: "Sign in again before connecting Discord.",
          ar: "سجّل الدخول مرة أخرى قبل ربط Discord.",
        },
        denied: {
          en: "Discord connection was cancelled.",
          ar: "تم إلغاء ربط Discord.",
        },
        expired: {
          en: "The secure Discord connection request expired. Please try again.",
          ar: "انتهت صلاحية طلب ربط Discord الآمن. حاول مرة أخرى.",
        },
        failed: {
          en: "Discord could not be connected. Please try again.",
          ar: "تعذر ربط Discord. حاول مرة أخرى.",
        },
      };
      const message = messages[result];
      if (message) setDiscordMessage(isAr ? message.ar : message.en);
    }
  }, [initialTab, isAr, setDiscordMessage]);

  useEffect(() => {
    const controller = new AbortController();
    setDiscordStatus("loading");
    void (async () => {
      try {
        const { response, payload } = await fetchClientJson<unknown>("/api/discord/identity", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!response.ok || !isDiscordIdentity(payload)) throw new Error("Discord identity unavailable");
        setDiscordConnection(payload.connection);
        setDiscordNeedsVerification(false);
        setShowDiscordUnlink(false);
        setDiscordStatus("ready");
      } catch {
        if (!controller.signal.aborted) setDiscordStatus("unavailable");
      }
    })();
    return () => controller.abort();
  }, [discordStatusRevision]);

  useEffect(() => () => {
    discordActionRef.current?.abort();
    discordActionRef.current = null;
  }, []);

  const hasMaxBankAccounts = bankAccounts.length >= 2;
  const bankOptions = getIsraeliBankOptions();
  const selectedBankIsKnown = bankOptions.some((option) => option.name === bankForm.bankName);

  function resetBankForm() {
    setEditingBankAccountId(null);
    setBankForm({
      accountHolderName: "",
      bankName: "",
      branchNumber: "",
      accountNumber: "",
      isDefault: false,
    });
  }

  useEffect(() => {
    const expectedUserId = settingsActorId;
    if (!canManageSellerBankAccounts || !expectedUserId) return;
    const controller = new AbortController();
    setBankStatus("loading");
    setBankAccountsMessage(null);
    void (async () => {
      try {
        const { response, payload } = await fetchClientJson<unknown>("/api/alpha-exchange/seller-settings", {
          cache: "no-store", signal: controller.signal, headers: { "x-alpha-expected-user-id": expectedUserId },
        });
        if (controller.signal.aborted) return;
        const accounts = bankAccountsFromPayload(payload);
        if (!response.ok || !accounts) throw new Error("Bank accounts unavailable");
        setBankAccounts(accounts);
        setBankStatus("ready");
      } catch {
        if (!controller.signal.aborted) {
          setBankStatus("unavailable");
          setBankAccountsMessage(isAr ? "تعذر تحميل الحسابات البنكية المحفوظة." : "Could not load saved bank accounts.");
        }
      }
    })();
    return () => controller.abort();
  }, [bankReadRevision, canManageSellerBankAccounts, settingsActorId, isAr, setBankAccountsMessage]);

  async function mutateBankAccount(action: "add_bank_account" | "update_bank_account" | "delete_bank_account", changes: Record<string, unknown>) {
    const expectedUserId = canonicalUserId ?? userId;
    if (!canManageSellerBankAccounts || bankStatus !== "ready" || bankActionRef.current || !expectedUserId) return;
    const controller = new AbortController();
    bankActionRef.current = controller;
    setBankAccountsBusy(true);
    setBankAccountsMessage(null);
    try {
      const { response, payload } = await fetchClientJson<unknown>("/api/alpha-exchange/seller-settings", {
        method: "PATCH", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Locale": locale, "x-alpha-expected-user-id": expectedUserId },
        body: JSON.stringify({ action, ...changes }),
      });
      if (controller.signal.aborted) return;
      const data = recordValue(payload);
      const accounts = bankAccountsFromPayload(payload);
      if (!response.ok || !data || !accounts) throw new Error("Bank save unconfirmed");
      if (action === "delete_bank_account") {
        if (data.ok !== true || accounts.some(account => account.id === changes.bankAccountId)) throw new Error("Deletion unconfirmed");
      } else {
        const account = data.bankAccount;
        if (!isSellerBankAccount(account)
          || (action === "update_bank_account" && account.id !== changes.bankAccountId)
          || (action === "add_bank_account" && bankAccounts.some(existing => existing.id === account.id))
          || account.accountHolderName !== String(changes.accountHolderName).trim()
          || account.bankName !== String(changes.bankName).trim()
          || account.branchNumber !== String(changes.branchNumber).replace(/\D/g, "")
          || account.accountLast4 !== String(changes.accountNumber).replace(/\D/g, "").slice(-4)
          || (changes.isDefault === true && !account.isDefault)
          || !accounts.some(saved => saved.id === account.id && saved.accountHolderName === account.accountHolderName
            && saved.bankName === account.bankName && saved.branchNumber === account.branchNumber && saved.accountLast4 === account.accountLast4
            && saved.isDefault === account.isDefault)) throw new Error("Bank account receipt mismatch");
      }
      setBankAccounts(accounts);
      setBankAccountsMessage(action === "delete_bank_account"
        ? (isAr ? "تم حذف الحساب البنكي." : "Bank account deleted.")
        : action === "update_bank_account" ? (isAr ? "تم تحديث الحساب البنكي." : "Bank account updated.")
          : (isAr ? "تمت إضافة الحساب البنكي." : "Bank account added."));
      resetBankForm();
    } catch {
      if (!controller.signal.aborted) {
        setBankStatus("unavailable");
        setBankAccountsMessage(isAr ? "لم نتمكن من تأكيد تغييرات الحساب البنكي. أعد تحميل الحسابات المحفوظة قبل إجراء تغيير آخر." : "Bank account changes could not be confirmed. Reload saved accounts before making another change.");
      }
    } finally {
      if (bankActionRef.current === controller) bankActionRef.current = null;
      if (!controller.signal.aborted) setBankAccountsBusy(false);
    }
  }

  function startEditBankAccount(account: SellerBankAccount) {
    setEditingBankAccountId(account.id);
    setBankForm({
      accountHolderName: account.accountHolderName,
      bankName: account.bankName,
      branchNumber: account.branchNumber,
      accountNumber: "",
      isDefault: account.isDefault === true,
    });
    setBankAccountsMessage(isAr ? "أدخل رقم الحساب الكامل لتأكيد التحديث." : "Enter the full account number to confirm update.");
  }

  async function handleBankAccountSubmit() {
    if (!canManageSellerBankAccounts) return;
    if (!bankForm.accountHolderName.trim() || !bankForm.bankName.trim() || !bankForm.branchNumber.trim() || !bankForm.accountNumber.trim()) {
      setBankAccountsMessage(isAr ? "جميع الحقول مطلوبة لإضافة أو تحديث الحساب البنكي." : "All fields are required to add or update a bank account.");
      return;
    }
    if (!editingBankAccountId && hasMaxBankAccounts) {
      setBankAccountsMessage(isAr ? "يمكنك حفظ حسابين بنكيين كحد أقصى." : "You can save up to 2 bank accounts.");
      return;
    }
    const payload = {
      accountHolderName: bankForm.accountHolderName,
      bankName: bankForm.bankName,
      branchNumber: bankForm.branchNumber,
      accountNumber: bankForm.accountNumber,
      isDefault: bankForm.isDefault,
      ...(editingBankAccountId ? { bankAccountId: editingBankAccountId } : {}),
    };
    await mutateBankAccount(editingBankAccountId ? "update_bank_account" : "add_bank_account", payload);
  }

  async function handleDeleteBankAccount(bankAccountId: string) {
    if (!canManageSellerBankAccounts) return;
    await mutateBankAccount("delete_bank_account", { bankAccountId });
  }

  useEffect(() => {
    const controller = new AbortController();
    setChannelStatus("loading");
    setWhatsappStatus("loading");
    setPhoneStatus("loading");
    setChannelMessage(null);
    void (async () => {
      try {
        const { response, payload } = await fetchClientJson<{
          preferences?: NotificationChannels; whatsapp?: Partial<WhatsAppChannelState>; phone?: { verified?: boolean; masked?: string | null };
        }>("/api/alpha-exchange/notification-preferences", {
          cache: "no-store", signal: controller.signal,
          ...(canonicalUserId ? { headers: { "x-alpha-expected-user-id": canonicalUserId } } : {}),
        });
        if (controller.signal.aborted) return;
        const channels = channelsFromPayload(payload);
        if (!response.ok || !channels) throw new Error("Notification preferences unavailable");
        setNotifChannels(channels);
        const savedWhatsApp = whatsAppFromPayload(payload);
        if (savedWhatsApp) { setWhatsappChannel(savedWhatsApp); setWhatsappStatus("ready"); setWhatsappMessage(null); }
        else setWhatsappStatus("unavailable");
        const savedPhone = payload.phone;
        if (typeof savedPhone?.verified === "boolean" && (savedPhone.masked === null || typeof savedPhone.masked === "string")
          && (!savedPhone.verified || typeof savedPhone.masked === "string")) {
          setPhoneVerified(savedPhone.verified);
          setVerifiedPhoneMasked(savedPhone.masked ?? null);
          setPhone(current => !current || current.includes("•") ? savedPhone.masked ?? "" : current);
          if (phoneRecoveryRef.current && savedPhone.verified) {
            setPhoneVerificationEditing(false); setPhoneCode(""); setPhoneSentTo(null); setPhone(savedPhone.masked ?? "");
          }
          phoneRecoveryRef.current = false;
          setPhoneStatus("ready");
        } else setPhoneStatus("unavailable");
        setChannelStatus("ready");
      } catch {
        if (!controller.signal.aborted) { setChannelStatus("unavailable"); setWhatsappStatus("unavailable"); setPhoneStatus("unavailable"); }
      }
    })();
    return () => controller.abort();
  }, [canonicalUserId, channelReadRevision, setChannelMessage, setWhatsappMessage]);

  useEffect(() => () => {
    privacySaveAbortRef.current?.abort();
    channelSaveAbortRef.current?.abort();
    bankActionRef.current?.abort();
    whatsappActionRef.current?.abort();
    phoneActionRef.current?.abort();
  }, []);

  async function savePrivacyPrefs(key: PrivacyKey, value: boolean) {
    if (privacyStatus !== "ready" || privacyBusyRef.current || !userId) return;
    privacyBusyRef.current = true;
    setPrivacyBusy(true);
    setPrivacyPrefs(current => ({ ...current, [key]: value }));
    setPrivacyMessage(isAr ? "جارٍ حفظ إعدادات الخصوصية…" : "Saving privacy settings…");
    const controller = new AbortController();
    privacySaveAbortRef.current = controller;
    try {
      const { response, payload } = await fetchClientJson<{ profile?: Record<string, unknown> }>("/api/auth/profile", {
        method: "PATCH", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Locale": locale, "x-alpha-expected-user-id": userId },
        // A change to one preference cannot overwrite a choice changed elsewhere.
        body: JSON.stringify({ [PRIVACY_FIELDS[key]]: key === "public_profile" ? !value : value }),
      });
      if (controller.signal.aborted) return;
      const saved = privacyFromProfile(payload?.profile);
      if (!response.ok || payload?.profile?.id !== userId || !saved || saved[key] !== value) throw new Error("Privacy save unconfirmed");
      setPrivacyPrefs(saved);
      setPrivacyMessage(isAr ? "تم حفظ إعدادات الخصوصية." : "Privacy settings saved.");
    } catch {
      if (!controller.signal.aborted) {
        setPrivacyStatus("unavailable");
        setPrivacyMessage(isAr ? "لم نتمكن من تأكيد تغييرات الخصوصية. أعد تحميل الإعدادات المحفوظة قبل إجراء تغيير آخر." : "Privacy changes could not be confirmed. Reload saved settings before making another change.");
      }
    } finally {
      privacyBusyRef.current = false;
      if (!controller.signal.aborted) setPrivacyBusy(false);
    }
  }

  async function saveNotificationChannels(key: keyof NotificationChannels, value: boolean) {
    const expectedUserId = canonicalUserId ?? userId;
    if (channelStatus !== "ready" || channelBusyRef.current || !expectedUserId) return;
    channelBusyRef.current = true;
    setChannelBusy(true);
    setNotifChannels(current => ({ ...current, [key]: value }));
    setChannelMessage(isAr ? "جارٍ حفظ تفضيلات الإشعارات…" : "Saving notification preferences…");
    const controller = new AbortController();
    channelSaveAbortRef.current = controller;
    try {
      const { response, payload } = await fetchClientJson<unknown>("/api/alpha-exchange/notification-preferences", {
        method: "PATCH", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Locale": locale, "x-alpha-expected-user-id": expectedUserId },
        body: JSON.stringify({ [key]: value }),
      });
      if (controller.signal.aborted) return;
      const saved = channelsFromPayload(payload);
      if (!response.ok || !saved || saved[key] !== value) throw new Error("Notification save unconfirmed");
      setNotifChannels(saved);
      setChannelMessage(isAr ? "تم حفظ تفضيلات الإشعارات." : "Notification preferences saved.");
      window.dispatchEvent(new CustomEvent("alpha-notification-preferences-changed", { detail: { source: "settings-delivery" } }));
    } catch {
      if (!controller.signal.aborted) {
        setChannelStatus("unavailable");
        setChannelMessage(isAr ? "لم نتمكن من تأكيد تغييرات الإشعارات. أعد تحميل التفضيلات المحفوظة قبل إجراء تغيير آخر." : "Notification changes could not be confirmed. Reload saved preferences before making another change.");
      }
    } finally {
      channelBusyRef.current = false;
      if (!controller.signal.aborted) setChannelBusy(false);
    }
  }

  async function saveWhatsAppChannel(changes: Partial<Pick<WhatsAppChannelState, "tradeUpdates" | "chatMessages">>) {
    const expectedUserId = canonicalUserId ?? userId;
    if (!expectedUserId || channelStatus !== "ready" || whatsappStatus !== "ready" || whatsappActionRef.current) return;
    const next = { ...whatsappChannel, ...changes };
    const attemptsNewOptIn = (next.tradeUpdates && !whatsappChannel.tradeUpdates) || (next.chatMessages && !whatsappChannel.chatMessages);
    if (!whatsappChannel.available && attemptsNewOptIn) {
      setWhatsappMessage(whatsAppAvailabilityMessage(whatsappChannel.status, isAr));
      return;
    }
    if ((next.tradeUpdates || next.chatMessages) && (!phoneVerified || phoneStatus !== "ready")) {
      setWhatsappMessage(isAr ? "وثّق رقم هاتفك قبل تفعيل إشعارات WhatsApp." : "Verify your phone before enabling WhatsApp notifications.");
      return;
    }
    const controller = new AbortController();
    whatsappActionRef.current = controller;
    setWhatsappBusy(true);
    setWhatsappMessage(isAr ? "جارٍ حفظ تفضيلات WhatsApp…" : "Saving WhatsApp preferences…");
    setWhatsappChannel(next);
    try {
      const { response, payload } = await fetchClientJson<unknown>("/api/alpha-exchange/notification-preferences", {
        method: "PATCH", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Locale": locale, "x-alpha-expected-user-id": expectedUserId },
        body: JSON.stringify({
          ...(changes.tradeUpdates !== undefined ? { whatsappTradeUpdates: changes.tradeUpdates } : {}),
          ...(changes.chatMessages !== undefined ? { whatsappChatMessages: changes.chatMessages } : {}),
          ...(next.tradeUpdates || next.chatMessages ? { whatsappConsentAccepted: true, whatsappConsentVersion: whatsappChannel.consentVersion } : {}),
        }),
      });
      if (controller.signal.aborted) return;
      const saved = whatsAppFromPayload(payload);
      if (!response.ok || !saved || (changes.tradeUpdates !== undefined && saved.tradeUpdates !== changes.tradeUpdates)
        || (changes.chatMessages !== undefined && saved.chatMessages !== changes.chatMessages)
        || ((saved.tradeUpdates || saved.chatMessages) && !saved.consented)) throw new Error("WhatsApp save unconfirmed");
      setWhatsappChannel(saved);
      setWhatsappMessage(isAr ? "تم حفظ تفضيلات WhatsApp." : "WhatsApp notification preferences saved.");
    } catch {
      if (!controller.signal.aborted) {
        setWhatsappStatus("unavailable");
        setWhatsappMessage(isAr ? "لم نتمكن من تأكيد تغييرات WhatsApp. أعد تحميل التفضيلات المحفوظة قبل إجراء تغيير آخر." : "WhatsApp changes could not be confirmed. Reload saved preferences before making another change.");
      }
    } finally {
      if (whatsappActionRef.current === controller) whatsappActionRef.current = null;
      if (!controller.signal.aborted) setWhatsappBusy(false);
    }
  }

  async function sendPhoneCode() {
    const expectedUserId = canonicalUserId ?? userId;
    if (!expectedUserId || phoneStatus !== "ready" || phoneBusyRef.current || phoneCooldown > 0 || !phone.trim() || phoneVerificationChannels?.[phoneChannel] === false) return;
    const requestedPhone = phone.trim();
    const requestedChannel = phoneChannel;
    const controller = new AbortController();
    phoneActionRef.current = controller;
    phoneBusyRef.current = true;
    setPhoneBusy("send");
    setPhoneMessage(null);
    setPhoneSentTo(requestedPhone);
    setPhoneCode("");
    // A lost receipt can still follow a delivered code. Do not immediately resend.
    setPhoneCooldown(60);
    try {
      const { response, payload } = await fetchClientJson<unknown>("/api/alpha-exchange/phone/send-code", {
        method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Locale": locale, "x-alpha-expected-user-id": expectedUserId },
        body: JSON.stringify({ phone: requestedPhone, channel: requestedChannel, locale }),
      });
      if (controller.signal.aborted) return;
      const data = recordValue(payload);
      if (!response.ok || data?.ok !== true || data.channel !== requestedChannel) throw new Error("Code delivery unconfirmed");
      setPhoneMessage(isAr ? `تم إرسال رمز التحقق عبر ${requestedChannel === "sms" ? "رسالة نصية" : "WhatsApp"}.` : `Verification code sent via ${requestedChannel === "sms" ? "SMS" : "WhatsApp"}.`);
    } catch {
      if (!controller.signal.aborted) setPhoneMessage(isAr ? "لم نتمكن من تأكيد إرسال الرمز. إذا وصلك رمز فأدخله أدناه. انتظر قبل طلب رمز آخر." : "Code delivery could not be confirmed. If a code arrives, enter it below. Wait before requesting another code.");
    } finally {
      if (phoneActionRef.current === controller) phoneActionRef.current = null;
      phoneBusyRef.current = false;
      if (!controller.signal.aborted) setPhoneBusy(null);
    }
  }

  async function verifyPhoneCode() {
    const expectedUserId = canonicalUserId ?? userId;
    if (!expectedUserId || phoneStatus !== "ready" || phoneBusyRef.current || !phoneSentTo || phoneSentTo !== phone.trim() || !/^\d{6}$/.test(phoneCode)) return;
    const controller = new AbortController();
    phoneActionRef.current = controller;
    phoneBusyRef.current = true;
    setPhoneBusy("verify");
    setPhoneMessage(null);
    try {
      const { response, payload } = await fetchClientJson<unknown>("/api/alpha-exchange/phone/verify-code", {
        method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Locale": locale, "x-alpha-expected-user-id": expectedUserId },
        body: JSON.stringify({ phone: phoneSentTo, code: phoneCode }),
      });
      if (controller.signal.aborted) return;
      const data = recordValue(payload);
      // These exact store errors confirm a rejected verification; other HTTP 400
      // responses may come from an uncertain write and still need reconciliation.
      if (response.status === 400 && (data?.error === "Invalid verification code." || data?.error === "Verification code expired or invalid. Request a new code.")) {
        setPhoneMessage(data.error === "Invalid verification code."
          ? (isAr ? "رمز التحقق غير صحيح." : "Invalid verification code.")
          : (isAr ? "رمز التحقق منتهي الصلاحية أو غير صالح. اطلب رمزًا جديدًا." : "Verification code expired or invalid. Request a new code."));
        return;
      }
      if (!response.ok || data?.ok !== true) throw new Error("Phone verification unconfirmed");
      setPhoneVerified(true);
      setVerifiedPhoneMasked(`${phoneSentTo.slice(0, 3)}•••${phoneSentTo.slice(-2)}`);
      window.dispatchEvent(new Event("alpha-auth-changed"));
      setPhoneVerificationEditing(false);
      setPhoneCode("");
      setPhoneSentTo(null);
      setPhoneMessage(isAr ? "تم توثيق رقم الهاتف. يمكنك الآن تفعيل قنوات الهاتف المتاحة." : "Phone verified. You can now enable available phone notification channels.");
    } catch {
      if (!controller.signal.aborted) {
        setPhoneStatus("unavailable");
        setPhoneMessage(isAr ? "لم نتمكن من تأكيد توثيق الهاتف. أعد تحميل حالة الهاتف قبل المحاولة مجددًا." : "Phone verification could not be confirmed. Reload phone status before trying again.");
      }
    } finally {
      if (phoneActionRef.current === controller) phoneActionRef.current = null;
      phoneBusyRef.current = false;
      if (!controller.signal.aborted) setPhoneBusy(null);
    }
  }

  const tabs: { key: Tab; labelEn: string; labelAr: string }[] = [
    { key: "profile", labelEn: "Profile", labelAr: "الملف الشخصي" },
    { key: "security", labelEn: "Security", labelAr: "الأمان" },
    { key: "notifications", labelEn: "Notifications", labelAr: "الإشعارات" },
    { key: "privacy", labelEn: "Privacy", labelAr: "الخصوصية" },
    { key: "account", labelEn: "Account", labelAr: "الحساب" },
  ];

  const privacyLabels: Record<PrivacyKey, { en: string; ar: string; descEn: string; descAr: string }> = {
    public_profile: {
      en: "Public profile visibility",
      ar: "ظهور الملف الشخصي",
      descEn: "Your profile is visible to everyone",
      descAr: "ملفك الشخصي مرئي للجميع",
    },
    show_trade_stats: {
      en: "Show trade statistics",
      ar: "إظهار إحصائيات التداول",
      descEn: "Show trade statistics on your profile",
      descAr: "إظهار إحصائيات التداول على ملفك",
    },
    show_last_active: {
      en: "Show last active time",
      ar: "إظهار آخر نشاط",
      descEn: "Show when you were last active",
      descAr: "إظهار وقت آخر نشاط لك",
    },
    allow_messages: {
      en: "Allow direct messages",
      ar: "السماح بالرسائل المباشرة",
      descEn: "Allow users to message you directly",
      descAr: "السماح للمستخدمين بمراسلتك مباشرة",
    },
    search_visibility: {
      en: "Allow profile search",
      ar: "الظهور في البحث",
      descEn: "Allow your profile to appear in user search",
      descAr: "السماح بظهور ملفك في نتائج البحث",
    },
    show_phone: {
      en: "Show phone number",
      ar: "إظهار رقم الهاتف",
      descEn: "Display your verified phone on public profile",
      descAr: "إظهار رقم هاتفك الموثق في الملف العام",
    },
    show_email: {
      en: "Show email",
      ar: "إظهار البريد الإلكتروني",
      descEn: "Display your email on public profile",
      descAr: "إظهار بريدك الإلكتروني في الملف العام",
    },
  };

  async function handleDiscordConnect() {
    if (discordActionRef.current || discordStatus !== "ready" || discordNeedsVerification) return;
    const controller = new AbortController();
    discordActionRef.current = controller;
    setDiscordBusy(true);
    setDiscordMessage(null);
    try {
      const { response, payload: data } = await fetchClientJson<unknown>("/api/discord/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
        signal: controller.signal,
      });
      if (discordActionRef.current !== controller) return;
      if (!response.ok || typeof data !== "object" || data === null
        || !("authorizationUrl" in data) || typeof data.authorizationUrl !== "string" || !data.authorizationUrl) {
        const error = typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
          ? data.error : "Could not start Discord connection.";
        setDiscordMessage(
          isAr ? "تعذر بدء ربط Discord." : error,
        );
        return;
      }
      window.location.assign(data.authorizationUrl);
    } catch (error) {
      if (discordActionRef.current !== controller) return;
      setDiscordMessage(error instanceof ClientRequestTimeoutError
        ? (isAr ? "استغرق بدء ربط Discord وقتًا أطول من المتوقع. حاول مرة أخرى." : "Starting Discord connection took too long. Please try again.")
        : (isAr ? "تعذر بدء ربط Discord." : "Could not start Discord connection."));
    } finally {
      if (discordActionRef.current === controller) {
        discordActionRef.current = null;
        setDiscordBusy(false);
      }
    }
  }

  async function handleDiscordUnlink() {
    if (discordActionRef.current || discordStatus !== "ready" || discordNeedsVerification) return;
    const controller = new AbortController();
    discordActionRef.current = controller;
    setDiscordBusy(true);
    setDiscordMessage(null);
    try {
      // One deadline includes the mutation, both response bodies, and read-back.
      // Never retry a mutation that the server may already have committed.
      const failure = await runClientRequest(controller, 15_000, async (signal) => {
        const response = await fetch("/api/discord/identity", { method: "DELETE", signal });
        signal.throwIfAborted();
        const data: unknown = await response.json();
        signal.throwIfAborted();
        if (!response.ok || typeof data !== "object" || data === null || !("unlinked" in data) || data.unlinked !== true) {
          const error = typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
            ? data.error : "Could not disconnect Discord.";
          return isAr ? "تعذر فصل Discord." : error;
        }
        const confirmationResponse = await fetch("/api/discord/identity", { cache: "no-store", signal });
        signal.throwIfAborted();
        const confirmation: unknown = await confirmationResponse.json();
        signal.throwIfAborted();
        if (!confirmationResponse.ok || !isDiscordIdentity(confirmation) || confirmation.connection !== null) {
          return isAr
            ? "تم إرسال طلب الفصل، لكن تعذر تأكيده. حدّث الصفحة للتحقق."
            : "Disconnect was requested but could not be confirmed. Refresh to verify.";
        }
        return null;
      });
      if (discordActionRef.current !== controller) return;
      if (failure) {
        setDiscordNeedsVerification(true);
        setShowDiscordUnlink(false);
        setDiscordMessage(failure);
        return;
      }
      setDiscordConnection(null);
      setShowDiscordUnlink(false);
      setDiscordMessage(
        isAr
          ? "تم فصل Discord. ستتم إزالة أدوار المجتمع المُدارة في الخلفية."
          : "Discord disconnected. Managed community roles will be removed in the background.",
      );
    } catch (error) {
      if (discordActionRef.current !== controller) return;
      setDiscordNeedsVerification(true);
      setShowDiscordUnlink(false);
      setDiscordMessage(error instanceof ClientRequestTimeoutError
        ? (isAr ? "تعذر تأكيد الفصل في الوقت المحدد. أعد التحقق من حالة الاتصال قبل المحاولة مجددًا." : "Disconnect could not be confirmed in time. Check connection status before trying again.")
        : (isAr ? "تعذر تأكيد فصل Discord. أعد التحقق من حالة الاتصال." : "Could not confirm Discord disconnect. Check connection status."));
    } finally {
      if (discordActionRef.current === controller) {
        discordActionRef.current = null;
        setDiscordBusy(false);
      }
    }
  }

  return (
    <section className="section-container page-shell">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-2xl font-semibold text-white">{isAr ? "الإعدادات" : "Settings"}</h1>
          <Link href="/profile" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {isAr ? "الملف الشخصي" : "Back to Profile"}
          </Link>
        </div>

        {/* Tabs */}
        <div className="mb-6 flex flex-wrap gap-1 rounded-xl border border-white/10 bg-black/30 p-1">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === tab.key
                  ? "bg-[#C9A227] text-black"
                  : "text-[#9CA3AF] hover:text-white"
              }`}
            >
              {isAr ? tab.labelAr : tab.labelEn}
            </button>
          ))}
        </div>

        <Card id="discord-connection" className="mb-6 border-[#5865F2]/30 bg-[#0B0B0B]/95">
          <CardHeader>
            <CardTitle>{isAr ? "الحسابات المرتبطة" : "Connected Accounts"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="font-medium text-white">Discord</p>
              <p className="mt-1 text-sm text-[#9CA3AF]">
                {isAr
                  ? "اربط حساب Discord بمجتمع Alpha Traders لمزامنة الأدوار المناسبة لحسابك."
                  : "Connect Discord to the Alpha Traders community and synchronize your eligible roles."}
              </p>
            </div>
            {discordStatus === "loading" ? (
              <p className="text-sm text-[#9CA3AF]" role="status">
                {isAr ? "جارٍ تحميل حالة الاتصال..." : "Loading connection status..."}
              </p>
            ) : discordStatus === "unavailable" ? (
              <p className="text-sm text-amber-100" role="status">
                {isAr ? "تعذر التحقق من حالة اتصال Discord حاليًا." : "Discord connection status is currently unavailable."}
              </p>
            ) : discordConnection ? (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#5865F2] text-lg font-semibold text-white" aria-hidden="true">
                    {discordConnection.username.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-white">
                      {discordConnection.globalName || discordConnection.username}
                    </p>
                    <p className="truncate text-sm text-[#9CA3AF]">
                      @{discordConnection.username}
                    </p>
                    <p className="mt-1 text-xs text-emerald-300">
                      {discordNeedsVerification
                        ? (isAr ? "آخر اتصال مؤكد — يلزم التحقق" : "Last confirmed connection — verification required")
                        : (isAr ? "متصل" : "Connected")}
                    </p>
                  </div>
                </div>
                {!showDiscordUnlink ? (
                  <Button
                    variant="secondary"
                    disabled={discordBusy || discordNeedsVerification}
                    onClick={() => setShowDiscordUnlink(true)}
                  >
                    {isAr ? "فصل Discord" : "Disconnect"}
                  </Button>
                ) : (
                  <div className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3">
                    <p className="max-w-sm text-xs text-amber-100">
                      {isAr
                        ? "سيؤدي الفصل إلى إزالة أدوار المجتمع المرتبطة بحسابك. يمكنك إعادة الربط لاحقًا."
                        : "Disconnecting removes your managed community roles. You can reconnect later."}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        variant="destructive"
                        disabled={discordBusy || discordNeedsVerification}
                        onClick={() => void handleDiscordUnlink()}
                      >
                        {isAr ? "تأكيد الفصل" : "Confirm disconnect"}
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={discordBusy}
                        onClick={() => setShowDiscordUnlink(false)}
                      >
                        {isAr ? "إلغاء" : "Cancel"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-[#D1D5DB]">
                  {isAr
                    ? "اربط حساب Discord لتلقي الأدوار المناسبة لحسابك في مجتمع Alpha Traders. نطلب إذن التعريف فقط."
                    : "Connect Discord to receive your eligible Alpha Traders community roles. We request identity access only."}
                </p>
                <Button
                  disabled={discordBusy}
                  onClick={() => void handleDiscordConnect()}
                  className="bg-[#5865F2] text-white hover:bg-[#4752C4]"
                >
                  {discordBusy
                    ? (isAr ? "جارٍ الاتصال..." : "Connecting...")
                    : (isAr ? "ربط Discord" : "Connect Discord")}
                </Button>
              </div>
            )}
            {discordStatus === "unavailable" || (discordStatus === "ready" && discordNeedsVerification) ? (
              <Button
                variant="secondary"
                disabled={discordBusy}
                onClick={() => {
                  setDiscordMessage(null);
                  setDiscordStatusRevision((revision) => revision + 1);
                }}
              >
                {isAr ? "إعادة التحقق من حالة الاتصال" : "Retry connection status"}
              </Button>
            ) : null}
            {discordMessage ? (
              <ActionFeedback revealKey={discordMessageFeedbackKey} as="p"
                className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-[#D1D5DB]"
                role="status"
              >
                {discordMessage}
              </ActionFeedback>
            ) : null}
          </CardContent>
        </Card>

        {/* Profile Tab */}
        {activeTab === "profile" && (
          <Card className="border-white/10 bg-[#0B0B0B]/95">
            <CardHeader>
              <CardTitle>{isAr ? "الملف الشخصي" : "Profile"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-[#D1D5DB]">
                {isAr
                  ? "يمكنك تعديل ملفك الشخصي من صفحة الملف الشخصي."
                  : "Edit your profile information from the profile page."}
              </p>
              <Link href="/profile" className={buttonVariants({ variant: "default" })}>
                {isAr ? "انتقل إلى الملف الشخصي" : "Go to Profile"}
              </Link>

              <WiseAccountsPanel key={canonicalSession?.user?.id ?? userId ?? "signed-out"} locale={locale} actorId={canonicalSession?.user?.id ?? userId ?? undefined} canReview={canonicalSession?.user?.role === "admin" || canonicalSession?.user?.role === "owner"} />

              {canManageSellerBankAccounts ? (
                <div id="seller-bank-accounts" className="space-y-3 rounded-2xl border border-white/10 bg-black/20 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-xs uppercase tracking-[0.14em] text-[#C9A227]">{isAr ? "الحسابات البنكية" : "Bank Accounts"}</p>
                      <p className="mt-1 text-sm text-[#D1D5DB]">
                        {isAr
                          ? "يمكنك حفظ حتى حسابين بنكيين لاستخدامهما في عروض التحويل البنكي."
                          : "Save up to two bank accounts for Bank Transfer listings."}
                      </p>
                    </div>
                    {bankStatus === "loading" ? <span className="text-xs text-[#9CA3AF]">{isAr ? "جارٍ التحميل..." : "Loading..."}</span> : null}
                  </div>

                  {bankStatus === "ready" && bankAccounts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#C9A227]/45 bg-[#C9A227]/10 p-3 text-sm text-[#FDE68A]">
                      <p className="font-medium">{isAr ? "لا توجد حسابات بنكية محفوظة." : "No saved bank accounts yet."}</p>
                      <p className="mt-1 text-xs text-[#E5E7EB]">{isAr ? "أضف حسابك البنكي الأول للبدء في إنشاء عروض التحويل البنكي." : "Add your first bank account to start creating Bank Transfer listings."}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {bankAccounts.map((account) => (
                        <div key={account.id} className="rounded-xl border border-white/10 bg-black/25 p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white">{getIsraeliBankDisplayName(account.bankName, locale)} {account.isDefault ? <span className="text-xs text-emerald-300">• {isAr ? "افتراضي" : "Default"}</span> : null}</p>
                              <p className="text-xs text-[#D1D5DB]">{isAr ? "صاحب الحساب" : "Account holder"}: <span className="text-white"><bdi dir="auto">{account.accountHolderName}</bdi></span></p>
                              <p className="text-xs text-[#D1D5DB]">{isAr ? "الفرع" : "Branch"}: <span className="text-white"><bdi dir="ltr">{account.branchNumber}</bdi></span></p>
                              <p className="text-xs text-[#D1D5DB]">{isAr ? "الحساب" : "Account"}: <span className="text-white"><bdi dir="ltr">{account.maskedAccountNumber ?? `****${account.accountLast4}`}</bdi></span></p>
                            </div>
                            <div className="flex gap-2">
                              <Button type="button" size="sm" variant="secondary" disabled={bankStatus !== "ready" || bankAccountsBusy} onClick={() => startEditBankAccount(account)}>
                                {isAr ? "تعديل" : "Edit"}
                              </Button>
                              <Button type="button" size="sm" variant="secondary" disabled={bankStatus !== "ready" || bankAccountsBusy} onClick={() => void handleDeleteBankAccount(account.id)}>
                                {isAr ? "حذف" : "Delete"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input
                      aria-label={isAr ? "اسم صاحب الحساب" : "Account holder name"}
                      placeholder={isAr ? "اسم صاحب الحساب" : "Account holder name"}
                      disabled={bankStatus !== "ready" || bankAccountsBusy}
                      value={bankForm.accountHolderName}
                      onChange={(event) => setBankForm((prev) => ({ ...prev, accountHolderName: event.target.value }))}
                    />
                    <select
                      aria-label={isAr ? "اختر البنك" : "Select bank"}
                      disabled={bankStatus !== "ready" || bankAccountsBusy}
                      value={bankForm.bankName}
                      onChange={(event) => setBankForm((prev) => ({ ...prev, bankName: event.target.value }))}
                      className="h-11 w-full rounded-xl border border-white/10 bg-[#080808] px-3 text-sm text-white outline-none transition focus:border-[#C9A227] focus:ring-2 focus:ring-[#C9A227]/25"
                    >
                      <option value="" className="bg-[#080808] text-white">{isAr ? "اختر البنك" : "Select bank"}</option>
                      {!selectedBankIsKnown && bankForm.bankName ? (
                        <option value={bankForm.bankName} className="bg-[#080808] text-white">{getIsraeliBankDisplayName(bankForm.bankName, locale)}</option>
                      ) : null}
                      {bankOptions.map((option) => (
                        <option key={option.code} value={option.name} className="bg-[#080808] text-white">
                          {getIsraeliBankDisplayName(option.name, locale)}
                        </option>
                      ))}
                    </select>
                    <Input
                      dir="ltr"
                      aria-label={isAr ? "رقم الفرع" : "Branch number"}
                      placeholder={isAr ? "رقم الفرع" : "Branch number"}
                      disabled={bankStatus !== "ready" || bankAccountsBusy}
                      value={bankForm.branchNumber}
                      onChange={(event) => setBankForm((prev) => ({ ...prev, branchNumber: event.target.value }))}
                    />
                    <Input
                      dir="ltr"
                      aria-label={isAr ? "رقم الحساب" : "Account number"}
                      placeholder={isAr ? "رقم الحساب" : "Account number"}
                      disabled={bankStatus !== "ready" || bankAccountsBusy}
                      value={bankForm.accountNumber}
                      onChange={(event) => setBankForm((prev) => ({ ...prev, accountNumber: event.target.value }))}
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB]">
                    <input
                      type="checkbox"
                      disabled={bankStatus !== "ready" || bankAccountsBusy}
                      checked={bankForm.isDefault}
                      onChange={(event) => setBankForm((prev) => ({ ...prev, isDefault: event.target.checked }))}
                    />
                    <span>{isAr ? "تعيين كحساب افتراضي" : "Set as default account"}</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      disabled={bankStatus !== "ready" || bankAccountsBusy || (!editingBankAccountId && hasMaxBankAccounts)}
                      onClick={() => void handleBankAccountSubmit()}
                    >
                      {bankAccountsBusy
                        ? (isAr ? "جارٍ الحفظ..." : "Saving...")
                        : editingBankAccountId
                          ? (isAr ? "تحديث الحساب" : "Update Account")
                          : (isAr ? "إضافة حساب بنكي" : "Add Bank Account")}
                    </Button>
                    {editingBankAccountId ? (
                      <Button type="button" variant="secondary" onClick={resetBankForm}>
                        {isAr ? "إلغاء التعديل" : "Cancel Edit"}
                      </Button>
                    ) : null}
                  </div>
                  {hasMaxBankAccounts && !editingBankAccountId ? (
                    <p className="text-xs text-amber-300">{isAr ? "وصلت إلى الحد الأقصى (حسابان بنكيان). احذف حسابًا قبل إضافة آخر." : "You reached the maximum (2 bank accounts). Delete one before adding another."}</p>
                  ) : null}
                  {bankAccountsMessage ? <ActionFeedback revealKey={bankAccountsMessageFeedbackKey} as="p" role={bankStatus === "unavailable" ? "alert" : "status"} className="text-xs text-[#FDE68A]">{bankAccountsMessage}</ActionFeedback> : null}
                  {bankStatus === "unavailable" ? <Button type="button" variant="secondary" onClick={() => setBankReadRevision(value => value + 1)}>{isAr ? "إعادة تحميل الحسابات البنكية" : "Reload bank accounts"}</Button> : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}

        {/* Security Tab */}
        {activeTab === "security" && (
          <Card className="border-white/10 bg-[#0B0B0B]/95">
            <CardHeader>
              <CardTitle>{isAr ? "الأمان" : "Security"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {userId ? <AccountSessionsPanel key={userId} userId={userId} isAr={isAr} /> : null}
              {!phoneVerificationEnabled ? (
                <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 p-4 text-sm text-sky-100">
                  {isAr
                    ? "التحقق من البريد الإلكتروني هو طريقة التحقق الوحيدة المفعّلة حاليًا. التحقق عبر الهاتف متوقف وغير مطلوب."
                    : "Email verification is the only verification method currently enabled. Phone verification is off and is not required."}
                </div>
              ) : null}
              <div className="rounded-xl border border-[#C9A227]/25 bg-[#C9A227]/5 p-4">
                <p className="mb-3 text-sm font-medium text-[#C9A227]">
                  {isAr ? "كيفية تغيير كلمة المرور:" : "To change your password:"}
                </p>
                <ol className="space-y-1 text-sm text-[#D1D5DB]" style={{ listStyleType: "decimal", paddingInlineStart: "1.25rem" }}>
                  <li>{isAr ? 'اضغط "إعادة تعيين كلمة المرور" أدناه' : 'Select "Reset password" below'}</li>
                  <li>{isAr ? "أدخل بريدك الإلكتروني لاستلام رابط إعادة التعيين" : "Enter your email to receive a reset link"}</li>
                </ol>
              </div>
              <Link href="/forgot-password" className={buttonVariants({ variant: "secondary" })}>
                {isAr ? "إعادة تعيين كلمة المرور" : "Reset password"}
              </Link>
            </CardContent>
          </Card>
        )}

        {/* Notifications Tab */}
        {activeTab === "notifications" && (
          <Card className="border-white/10 bg-[#0B0B0B]/95">
            <CardHeader>
              <CardTitle>{isAr ? "الإشعارات" : "Notifications"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs text-[#9CA3AF]">
                {isAr
                  ? "يمكنك ضبط قنوات الإشعارات وتفضيلات التنبيهات من هنا."
                  : "Manage delivery channels and alert preferences from here."}
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] p-4">
                  <span className="text-sm text-[#D1D5DB]">{isAr ? "إشعارات داخل المنصة" : "In-app notifications"}</span>
                  <PillToggle
                    label={isAr ? "إشعارات داخل المنصة" : "In-app notifications"}
                    checked={notifChannels.inApp}
                    disabled={channelStatus !== "ready" || channelBusy}
                    onChange={(v) => void saveNotificationChannels("inApp", v)}
                  />
                </div>
                <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] p-4">
                  <span className="text-sm text-[#D1D5DB]">{isAr ? "إشعارات البريد الإلكتروني" : "Email notifications"}</span>
                  <PillToggle
                    label={isAr ? "إشعارات البريد الإلكتروني" : "Email notifications"}
                    checked={notifChannels.email}
                    disabled={channelStatus !== "ready" || channelBusy}
                    onChange={(v) => void saveNotificationChannels("email", v)}
                  />
                </div>
                {smsDeliveryEnabled ? <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] p-4">
                  <span className="text-sm text-[#D1D5DB]">{isAr ? "إشعارات الرسائل النصية" : "SMS notifications"}</span>
                  <PillToggle
                    label={isAr ? "إشعارات الرسائل النصية" : "SMS notifications"}
                    checked={notifChannels.sms}
                    disabled={channelStatus !== "ready" || phoneStatus !== "ready" || channelBusy}
                    onChange={(v) => {
                      if (v && !phoneVerified) {
                        setPhoneMessage(isAr ? "وثّق رقم هاتفك قبل تفعيل إشعارات SMS." : "Verify your phone number before enabling SMS notifications.");
                        return;
                      }
                      void saveNotificationChannels("sms", v);
                    }}
                  />
                </div> : null}
                {phoneVerificationEnabled ? <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-2">
                  <p className="text-sm text-[#D1D5DB]">{phoneVerified ? (isAr ? "رقم الهاتف موثّق لخدمات الهاتف وWhatsApp." : "Phone verified for phone and WhatsApp services.") : (isAr ? "وثّق رقم هاتفك مع رمز الدولة." : "Verify your phone number, including its country code.")}</p>
                  {phoneVerified && verifiedPhoneMasked ? <p className="text-xs text-[#9CA3AF]"><bdi dir="ltr">{verifiedPhoneMasked}</bdi></p> : null}
                  {phoneVerified && !phoneVerificationEditing ? <Button type="button" variant="secondary" disabled={phoneStatus !== "ready" || Boolean(phoneBusy)} onClick={() => { setPhoneVerificationEditing(true); setPhone(""); setPhoneCode(""); setPhoneMessage(null); }}>{isAr ? "إعادة التحقق من الهاتف" : "Reverify phone"}</Button> : null}
                  {(!phoneVerified || phoneVerificationEditing) && <div className="space-y-3">
                    <PhoneVerificationChannelPicker locale={isAr ? "ar" : "en"} value={phoneChannel} onChange={setPhoneChannel} disabled={phoneStatus !== "ready" || Boolean(phoneBusy)} channels={phoneVerificationChannels} />
                    <div className="flex flex-wrap gap-2">
                    <Input type="tel" autoComplete="tel" dir="ltr" maxLength={30} disabled={phoneStatus !== "ready" || Boolean(phoneBusy)} aria-label={isAr ? "رقم الهاتف" : "Phone number"} value={phone} onChange={(event) => { setPhone(event.target.value); setPhoneCode(""); setPhoneSentTo(null); setPhoneMessage(null); }} placeholder="+972 50 123 4567" className="max-w-xs" />
                    <Button type="button" variant="secondary" loading={phoneBusy === "send"} disabled={phoneStatus !== "ready" || Boolean(phoneBusy) || !phone.trim() || phoneCooldown > 0 || phoneVerificationChannels?.[phoneChannel] === false} onClick={() => void sendPhoneCode()}>{phoneCooldown > 0 ? (isAr ? `أعد الإرسال بعد ${phoneCooldown} ثانية` : `Resend in ${phoneCooldown}s`) : (isAr ? "إرسال الرمز" : "Send code")}</Button>
                    <Input type="text" inputMode="numeric" dir="ltr" autoComplete="one-time-code" maxLength={6} disabled={phoneStatus !== "ready" || !phoneSentTo || Boolean(phoneBusy)} aria-label={isAr ? "رمز التحقق" : "Verification code"} value={phoneCode} onChange={(event) => setPhoneCode(normalizePhoneVerificationCodeInput(event.target.value))} placeholder={isAr ? "رمز من 6 أرقام" : "6-digit code"} className="max-w-36" />
                    <Button type="button" loading={phoneBusy === "verify"} disabled={phoneStatus !== "ready" || Boolean(phoneBusy) || !phoneSentTo || !/^\d{6}$/.test(phoneCode)} onClick={() => void verifyPhoneCode()}>{isAr ? "تحقق" : "Verify"}</Button>
                    </div>
                  </div>}
                  {phoneMessage || phoneStatus !== "ready" ? <ActionFeedback revealKey={phoneMessageFeedbackKey} as="p" role={phoneStatus === "unavailable" ? "alert" : "status"} className="text-sm text-[#C9A227]">{phoneMessage ?? (phoneStatus === "loading" ? (isAr ? "جارٍ تحميل حالة الهاتف…" : "Loading phone status…") : (isAr ? "تعذر تحميل حالة الهاتف." : "Could not load phone status."))}</ActionFeedback> : null}
                  {phoneStatus === "unavailable" ? <Button type="button" variant="secondary" onClick={() => { phoneRecoveryRef.current = true; setPhoneMessage(null); setChannelReadRevision(value => value + 1); }}>{isAr ? "إعادة تحميل حالة الهاتف" : "Reload phone status"}</Button> : null}
                </div> : (
                  <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 p-4 text-sm text-sky-100">
                    {isAr
                      ? "التحقق من البريد الإلكتروني هو طريقة التحقق الوحيدة المفعّلة حاليًا. التحقق عبر الهاتف ورسائل SMS متوقفان."
                      : "Email verification is the only verification method currently enabled. Phone verification and SMS are off."}
                  </div>
                )}
                {!canonicalSession || interfaceAccess.trading ? <div className="space-y-3 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.04] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-white">WhatsApp Business</p>
                      <p className="mt-1 text-xs text-[#9CA3AF]">
                        {brandText(whatsappStatus === "ready" ? whatsAppAvailabilityMessage(whatsappChannel.status, isAr)
                          : (isAr ? "ستظهر حالة القناة بعد تحميل إعداداتك المحفوظة." : "Channel availability is shown after your saved settings load."))}
                      </p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${whatsappChannel.sendingEnabled ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-200"}`}>
                      {whatsappStatus !== "ready" ? (isAr ? "الحالة غير مؤكدة" : "Status unconfirmed")
                        : whatsappChannel.sendingEnabled ? (isAr ? "مفعّل" : "Active") : (isAr ? "غير مفعّل" : "Not active")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-black/20 p-3">
                    <span className="text-sm text-[#D1D5DB]">{isAr ? "تحديثات الطلب وغرفة التداول" : "Request and Trade Room updates"}</span>
                    <PillToggle
                      label={isAr ? "تحديثات الطلب وغرفة التداول" : "Request and Trade Room updates"}
                      checked={whatsappChannel.tradeUpdates}
                      disabled={channelStatus !== "ready" || whatsappStatus !== "ready" || phoneStatus !== "ready" || whatsappBusy || !whatsappChannel.available || !phoneVerified}
                      onChange={(value) => void saveWhatsAppChannel({ tradeUpdates: value })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-black/20 p-3">
                    <span className="text-sm text-[#D1D5DB]">{isAr ? "تنبيه بوجود رسالة جديدة" : "New message waiting alerts"}</span>
                    <PillToggle
                      label={isAr ? "تنبيه بوجود رسالة جديدة" : "New message waiting alerts"}
                      checked={whatsappChannel.chatMessages}
                      disabled={channelStatus !== "ready" || whatsappStatus !== "ready" || phoneStatus !== "ready" || whatsappBusy || !whatsappChannel.available || !phoneVerified}
                      onChange={(value) => void saveWhatsAppChannel({ chatMessages: value })}
                    />
                  </div>
                  <p className="text-xs leading-5 text-[#9CA3AF]">
                    {brandText(whatsappChannel.consentText ?? (isAr
                      ? "عند التفعيل، أوافق على استلام تنبيهات Alpha Traders على رقم WhatsApp الموثّق. لا تتضمن الرسائل نص المحادثة أو تفاصيل المعاملة، ويمكنني إيقافها من الإعدادات أو بالرد STOP."
                      : "By enabling, I agree to receive Alpha Traders alerts on my verified WhatsApp number. Messages do not include chat text or transaction details, and I can opt out in Settings or by replying STOP."))}
                  </p>
                  {whatsappChannel.consented ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={channelStatus !== "ready" || whatsappStatus !== "ready" || whatsappBusy}
                      onClick={() => void saveWhatsAppChannel({ tradeUpdates: false, chatMessages: false })}
                    >
                      {isAr ? "إيقاف جميع إشعارات WhatsApp" : "Turn off all WhatsApp notifications"}
                    </Button>
                  ) : null}
                  {whatsappMessage || whatsappStatus !== "ready" ? <ActionFeedback revealKey={whatsappMessageFeedbackKey} as="p" role={whatsappStatus === "unavailable" ? "alert" : "status"} className="text-xs text-[#C9A227]">{whatsappMessage ?? (whatsappStatus === "loading" ? (isAr ? "جارٍ تحميل تفضيلات WhatsApp…" : "Loading WhatsApp preferences…") : (isAr ? "تعذر تحميل تفضيلات WhatsApp المحفوظة." : "Could not load saved WhatsApp preferences."))}</ActionFeedback> : null}
                  {whatsappStatus === "unavailable" ? <Button type="button" variant="secondary" onClick={() => setChannelReadRevision(value => value + 1)}>{isAr ? "إعادة تحميل تفضيلات WhatsApp" : "Reload WhatsApp preferences"}</Button> : null}
                </div> : null}
              </div>
              {channelStatus !== "ready" || channelMessage ? <ActionFeedback revealKey={channelFeedbackKey} as="p" role={channelStatus === "unavailable" ? "alert" : "status"} className="rounded-xl border border-white/15 bg-white/[0.02] p-3 text-sm text-[#D1D5DB]">
                {channelMessage ?? (channelStatus === "loading"
                  ? (isAr ? "جارٍ تحميل تفضيلات الإشعارات…" : "Loading notification preferences…")
                  : (isAr ? "تعذر تحميل تفضيلات الإشعارات المحفوظة." : "Could not load saved notification preferences."))}
              </ActionFeedback> : null}
              {channelStatus === "unavailable" ? <Button type="button" variant="secondary" onClick={() => setChannelReadRevision(value => value + 1)}>{isAr ? "إعادة تحميل تفضيلات الإشعارات" : "Reload notification preferences"}</Button> : null}
            </CardContent>
          </Card>
        )}

        {/* Privacy Tab */}
        {activeTab === "privacy" && (
          <Card className="border-white/10 bg-[#0B0B0B]/95">
            <CardHeader>
              <CardTitle>{isAr ? "الخصوصية" : "Privacy"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs text-[#9CA3AF]">
                {isAr
                  ? "تظهر هويتك بمعرّف AT فقط. اسمك الشخصي ورقم هاتفك وبريدك الإلكتروني خاصة."
                  : "Your public identity uses your AT ID. Your personal name, phone and email stay private."}
              </div>
              <div className="space-y-3">
                {PRIVACY_KEYS.filter(key => key !== "show_phone" && key !== "show_email"
                  && (key !== "show_trade_stats" || !canonicalSession || interfaceAccess.trading)).map((key) => (
                  <div key={key} className="flex items-start justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
                    <div>
                      <p className="text-sm font-medium text-[#D1D5DB]">
                        {isAr ? privacyLabels[key].ar : privacyLabels[key].en}
                      </p>
                      <p className="mt-0.5 text-xs text-[#9CA3AF]">
                        {isAr ? privacyLabels[key].descAr : privacyLabels[key].descEn}
                      </p>
                    </div>
                    <PillToggle
                      label={isAr ? privacyLabels[key].ar : privacyLabels[key].en}
                      checked={privacyPrefs[key]}
                      disabled={privacyStatus !== "ready" || privacyBusy}
                      onChange={(v) => void savePrivacyPrefs(key, v)}
                    />
                  </div>
                ))}
              </div>
              {privacyStatus !== "ready" || privacyMessage ? <ActionFeedback revealKey={privacyMessageFeedbackKey} as="p" role={privacyStatus === "unavailable" ? "alert" : "status"} className="rounded-xl border border-white/15 bg-white/[0.02] p-3 text-sm text-[#D1D5DB]">
                {privacyMessage ?? (privacyStatus === "loading"
                  ? (isAr ? "جارٍ تحميل إعدادات الخصوصية…" : "Loading privacy settings…")
                  : (isAr ? "تعذر تحميل إعدادات الخصوصية المحفوظة." : "Could not load saved privacy settings."))}
              </ActionFeedback> : null}
              {privacyStatus === "unavailable" ? <Button type="button" variant="secondary" onClick={() => setPrivacyReadRevision(value => value + 1)}>{isAr ? "إعادة تحميل إعدادات الخصوصية" : "Reload privacy settings"}</Button> : null}
            </CardContent>
          </Card>
        )}

        {/* Account Tab */}
        {activeTab === "account" && (
          <div className="space-y-4">
            <Card className="border-white/10 bg-[#0B0B0B]/95">
              <CardHeader>
                <CardTitle>{isAr ? "تصدير البيانات" : "Export Account Data"}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-[#D1D5DB]">
                  {isAr
                    ? "اطلب نسخة من بياناتك عبر نموذج الدعم. سيتحقق الفريق من ملكية الحساب ويرتّب تسليم البيانات بأمان."
                    : "Request a copy of your data through the support form. The team will verify account ownership and arrange secure delivery."}
                </p>
                <Link
                  className={buttonVariants({ variant: "secondary" })}
                  href="/contact?topic=account-data-export"
                  locale={locale}
                >
                  {isAr ? "طلب بيانات الحساب" : "Request account data"}
                </Link>
              </CardContent>
            </Card>

            <Card className="border-red-500/20 bg-[#0B0B0B]/95">
              <CardHeader>
                <CardTitle className="text-red-400">{isAr ? "منطقة الخطر" : "Danger Zone"}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-[#D1D5DB]">
                  {isAr
                    ? "حذف حسابك إجراء لا يمكن التراجع عنه."
                    : "Deleting your account is permanent and cannot be undone."}
                </p>
                <Link
                  className={buttonVariants({ variant: "destructive" })}
                  href="/account-deletion"
                  locale={locale}
                >
                  {isAr ? "بدء طلب حذف الحساب" : "Start account deletion request"}
                </Link>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </section>
  );
}
