import { formatPublicAccountId, normalizePublicAccountId } from "@/lib/format-id";
import { redactPrivateContactDetails } from "@/lib/privacy-redaction";

type IdentityUser = { id: string; role?: string; roles?: readonly string[]; sellerStatus?: string; fullName?: string; buyerDisplayName?: string; email?: string; whatsappNumber?: string; disabled?: boolean };

export function isPublicOwnerIdentity(user?: IdentityUser | null) {
  return Boolean(user && !user.disabled && (user.role === "owner" || user.roles?.includes("owner")));
}

/** Owner identity is public; member identities remain their dashboard AT IDs. */
export function publicAccountName(user: IdentityUser) {
  return isPublicOwnerIdentity(user) ? user.fullName?.trim() || "Alpha Traders Owner" : publicAccountId(user);
}

/** PRIVATE label. Use only inside an already server-authorized owner projection. */
export function ownerAccountName(user: IdentityUser) {
  if (isPublicOwnerIdentity(user)) return publicAccountName(user);
  const id = publicAccountId(user);
  const name = user.fullName?.trim();
  // Do not fabricate a real name, or repeat an already formatted account ID.
  if (!name || normalizePublicAccountId(name)) return id;
  if (name.startsWith(`${id} (`) && name.endsWith(")")) return name;
  return `${id} (${name})`;
}

/** Call with a canonical server-resolved viewer, never a client-supplied role. */
export function accountNameForViewer(user: IdentityUser, viewer?: IdentityUser | null) {
  return isPublicOwnerIdentity(viewer) ? ownerAccountName(user) : publicAccountName(user);
}

/** Restores canonical names in stored AT-ID messages for an authorized owner view. */
export function ownerIdentityText(users: readonly IdentityUser[]) {
  const names = new Map<string, string>();
  const owners = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const user of users) {
    const id = publicAccountId(user);
    if (owners.has(id) && owners.get(id) !== user.id) ambiguous.add(id);
    else { owners.set(id, user.id); names.set(id, ownerAccountName(user)); }
  }
  // Free-text AT labels alone cannot disambiguate a collision. Never guess a name.
  for (const id of ambiguous) names.delete(id);
  return (value?: string) => (value ?? "").replace(/(?:AT-|#[SB]-)\d{6,7}\b/g, (id, offset: number, text: string) => {
    const normalized = normalizePublicAccountId(id) ?? id;
    const label = names.get(normalized);
    if (!label) return id;
    const suffix = label.startsWith(normalized) ? label.slice(normalized.length) : "";
    // Re-rendering an owner-projected message must not append the name twice.
    return suffix && text.slice(offset + id.length).startsWith(suffix) ? normalized : label;
  });
}

/** The same account identifier used by the dashboard, never a user-entered alias. */
export function publicAccountId(user: IdentityUser) {
  return formatPublicAccountId(undefined, user.id);
}

/** Redacts known identities in historical free text without touching trade amounts or credentials. */
export function identityTextRedactor(users: readonly IdentityUser[], includeNameParts = false) {
  const aliases = new Map<string, string>();
  // Standalone financial labels and numeric aliases are ambiguous in historical text.
  const reserved = /^(buyer|seller|owner|admin|member|trader|alpha|test|user|system|USDT|USD|ILS|BTC|ETH|TRC20|BEP20|ERC20|SOL)$/i;
  const isIdentityAlias = (name: string) => /\p{L}/u.test(name) && !normalizePublicAccountId(name) && !reserved.test(name);
  for (const user of users) {
    if (isPublicOwnerIdentity(user)) continue;
    const identity = publicAccountId(user);
    for (const name of [user.fullName, user.buyerDisplayName]) {
      const normalized = name?.trim().normalize("NFKC") ?? "";
      if (!isIdentityAlias(normalized)) continue;
      aliases.set(normalized, identity);
      for (const part of includeNameParts ? normalized.split(/\s+/) : []) {
        if (part.length >= 3 && isIdentityAlias(part)) aliases.set(part, identity);
      }
    }
  }
  const names = [...aliases.keys()].sort((a, b) => b.length - a.length);
  const pattern = names.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}_])`, "giu") : null;
  const insensitiveAliases = new Map([...aliases].map(([name, id]) => [name.toLocaleLowerCase(), id]));
  return (value: string | undefined) => {
    const text = redactPrivateContactDetails(String(value ?? "").normalize("NFKC"))
      .replace(/#[SB]-\d{6,7}\b/g, id => normalizePublicAccountId(id) ?? id);
    return pattern ? text.replace(pattern, name => insensitiveAliases.get(name.toLocaleLowerCase()) ?? "[private name removed]") : text;
  };
}
