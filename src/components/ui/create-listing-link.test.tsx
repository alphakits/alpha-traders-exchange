import type { ComponentProps } from "react";
import type { InterfaceSessionUser } from "@alpha-traders/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreateListingLink } from "./create-listing-link";

let user: InterfaceSessionUser | null = null;
vi.mock("@/components/auth/canonical-session-provider", () => ({
  useOptionalCanonicalSession: () => ({ user }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, locale, ...props }: ComponentProps<"a"> & { locale?: string }) => {
    void locale;
    return <a {...props}>{children}</a>;
  },
}));
afterEach(() => { cleanup(); user = null; });

describe("Create Listing shortcuts on public navigation surfaces", () => {
  it.each<InterfaceSessionUser | null>([
    null,
    { role: "buyer", sellerStatus: "buyer" },
    { role: "student", sellerStatus: "buyer" },
    { role: "buyer", sellerStatus: "pending_seller_approval" },
    { role: "approved_seller", sellerStatus: "pending_seller_approval" },
    { role: "approved_seller", sellerStatus: "suspended" },
    { role: "approved_seller", sellerStatus: "rejected" },
  ])("does not expose seller creation for an ineligible canonical session: %j", (sessionUser) => {
    user = sessionUser;
    render(<CreateListingLink href="/usdt-exchange#create-listing">Create a listing</CreateListingLink>);
    expect(screen.queryByRole("link", { name: "Create a listing" })).toBeNull();
  });

  it.each<InterfaceSessionUser>([
    { role: "buyer", sellerStatus: "approved_seller" },
    { role: "approved_seller", sellerStatus: "approved_seller" },
    { role: "admin", sellerStatus: "buyer" },
    { role: "owner", sellerStatus: "buyer" },
    { role: "buyer", roles: ["owner"], sellerStatus: "suspended" },
  ])("keeps the approved destination and accessible label for eligible accounts: %j", (sessionUser) => {
    user = sessionUser;
    render(<CreateListingLink href="/usdt-exchange#create-listing">Create a listing</CreateListingLink>);
    const link = screen.getByRole("link", { name: "Create a listing" });
    expect(link.getAttribute("href")).toBe("/usdt-exchange#create-listing");
    expect(link.classList.contains("seller-cta")).toBe(true);
  });

  it("removes an already-rendered shortcut when canonical approval is revoked", () => {
    user = { role: "approved_seller", sellerStatus: "approved_seller" };
    const view = render(<CreateListingLink href="/usdt-exchange#create-listing">Create a listing</CreateListingLink>);
    expect(screen.getByRole("link", { name: "Create a listing" })).toBeTruthy();
    user = { role: "approved_seller", sellerStatus: "suspended" };
    view.rerender(<CreateListingLink href="/usdt-exchange#create-listing">Create a listing</CreateListingLink>);
    expect(screen.queryByRole("link", { name: "Create a listing" })).toBeNull();
  });
});
