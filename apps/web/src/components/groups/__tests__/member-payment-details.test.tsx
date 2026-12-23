// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { GroupMember } from "@template/supabase";
import type { MemberBalance } from "@template/shared";

const { get, save, remove, refresh, toast, net } = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  refresh: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  net: { online: true },
}));
vi.mock("@/app/actions/member-payment-details", () => ({
  getMemberPaymentDetails: get,
  saveMemberPaymentDetails: save,
  deleteMemberPaymentDetails: remove,
}));
vi.mock("@/app/actions/collaboration", () => ({}));
vi.mock("@/app/actions/members", () => ({}));
vi.mock("@/app/actions/groups", () => ({}));
vi.mock("@/app/actions/categories", () => ({}));
vi.mock("@/app/actions/payments", () => ({}));
vi.mock("../MemberInvitationControls", () => ({ MemberInvitationControls: () => null }));
vi.mock("../SharedLinkSection", () => ({ SharedLinkSection: () => null }));
vi.mock("@/components/OutboxProvider", () => ({ useWebOutbox: () => ({ enqueue: vi.fn() }) }));
vi.mock("@/hooks/useOnline", () => ({ useOnline: () => net.online }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast }));

import { BalanceSummary } from "../BalanceSummary";
import { GroupSettingsClient } from "../GroupSettingsClient";
import { MemberPaymentDetails } from "../MemberPaymentDetails";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(): void {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  net.online = true;
});

const GROUP = "00000000-0000-4000-8000-0000000000aa";
const CARLA = "00000000-0000-4000-8000-000000000003";
const saved = {
  gcash_name: "Carla D.",
  gcash_number: "09170001111",
  bank_name: null,
  bank_account_name: null,
  bank_account_number: null,
  notes: "Line one\nLine two",
  show_on_shared_links: true,
  share_full_numbers: true,
};
const ok = { data: null, error: null };

/** Returns a rerender that keeps the providers. */
function mount(ui: React.ReactElement): (next: React.ReactElement) => void {
  const client = new QueryClient();
  const wrap = (node: React.ReactElement): React.ReactElement => (
    <QueryClientProvider client={client}>{node}</QueryClientProvider>
  );
  const { rerender } = render(wrap(ui));
  return (next) => rerender(wrap(next));
}
const details = (): React.ReactElement => (
  <MemberPaymentDetails groupId={GROUP} memberId={CARLA} memberName="Carla" />
);
function open(): (next: React.ReactElement) => void {
  const rerender = mount(details());
  fireEvent.click(screen.getByRole("button", { name: "How to pay Carla" }));
  return rerender;
}
const field = (label: string): HTMLInputElement => screen.getByLabelText(label) as HTMLInputElement;
const button = (name: string): HTMLElement => screen.getByRole("button", { name });

describe("how to pay a member without an account", () => {
  it("shows loading, then an empty form with the iPhone app's defaults, and adds details", async () => {
    let answer: (value: unknown) => void = () => undefined;
    get.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    save.mockResolvedValue(ok);
    open();
    expect(screen.getByRole("status").textContent).toContain("Loading");
    expect(screen.queryByLabelText("GCash number")).toBeNull();
    answer(ok);

    fireEvent.change(await screen.findByLabelText("GCash number"), { target: { value: "0917" } });
    expect(field("Show on shared links").checked).toBe(true);
    expect(field("Show full account numbers").checked).toBe(false);
    expect(screen.queryByRole("button", { name: "Remove payment details" })).toBeNull();
    fireEvent.click(button("Save payment details"));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Payment details saved"));
    expect(save).toHaveBeenCalledWith(
      CARLA,
      expect.objectContaining({
        payer_display_name: "Carla",
        gcash_number: "0917",
        show_on_shared_links: true,
        share_full_numbers: false,
      }),
    );
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows what is saved and keeps the untouched fields when editing", async () => {
    get.mockResolvedValue({ data: saved, error: null });
    save.mockResolvedValue(ok);
    open();
    await screen.findByLabelText("GCash number");
    expect(field("GCash number").value).toBe("09170001111");
    expect(field("Notes (optional)").value).toBe("Line one\nLine two");
    fireEvent.change(field("GCash number"), { target: { value: "0999" } });
    fireEvent.click(field("Show on shared links"));
    expect(screen.queryByLabelText("Show full account numbers")).toBeNull();
    fireEvent.click(button("Save payment details"));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        CARLA,
        expect.objectContaining({
          gcash_name: "Carla D.",
          gcash_number: "0999",
          notes: "Line one\nLine two",
          show_on_shared_links: false,
          share_full_numbers: false,
        }),
      ),
    );
  });

  it("offers no form after a failed load, so saved details can't be overwritten", async () => {
    get.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({ data: saved, error: null });
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't reach Talli");
    expect(screen.queryByLabelText("GCash number")).toBeNull();
    fireEvent.click(button("Try again"));
    await screen.findByLabelText("GCash number");
    expect(field("GCash number").value).toBe("09170001111");
  });

  it("shows the server's refusal and keeps what was typed", async () => {
    get.mockResolvedValue(ok);
    save.mockResolvedValue({
      data: null,
      error: "This person has their own Talli account or has left the group, so you can't change their payment details.",
    });
    open();
    fireEvent.change(await screen.findByLabelText("GCash number"), { target: { value: "0917" } });
    fireEvent.click(button("Save payment details"));
    expect((await screen.findByRole("alert")).textContent).toContain("has left the group");
    expect(field("GCash number").value).toBe("0917");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("reports a save that fails after the dialog was closed", async () => {
    let answer: (value: unknown) => void = () => undefined;
    get.mockResolvedValue({ data: saved, error: null });
    save.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    open();
    await screen.findByLabelText("GCash number");
    fireEvent.click(button("Save payment details"));
    fireEvent.click(button("Close"));
    answer({ data: null, error: "Couldn't save" });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Carla: Couldn't save"));
  });

  it("removes only after confirming", async () => {
    get.mockResolvedValue({ data: saved, error: null });
    remove.mockResolvedValue(ok);
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Remove payment details" }));
    expect(remove).not.toHaveBeenCalled();
    // Focus follows the confirmation in, and back out when it's cancelled.
    expect(document.activeElement).toBe(button("Keep"));
    fireEvent.click(button("Keep"));
    expect(document.activeElement).toBe(button("Remove payment details"));
    fireEvent.click(button("Remove payment details"));
    fireEvent.click(button("Remove"));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(CARLA));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Payment details removed"));
  });

  it("says so when opened offline, and loads once back online", async () => {
    get.mockResolvedValue({ data: saved, error: null });
    net.online = false;
    const rerender = open();
    expect(screen.getByRole("alert").textContent).toContain("You're offline");
    expect(get).not.toHaveBeenCalled();
    net.online = true;
    rerender(details());
    fireEvent.click(button("Try again"));
    expect(((await screen.findByLabelText("GCash number")) as HTMLInputElement).value).toBe("09170001111");
  });

  it("says so inside the dialog when the connection drops before saving", async () => {
    get.mockResolvedValue({ data: saved, error: null });
    const rerender = open();
    fireEvent.change(await screen.findByLabelText("GCash number"), { target: { value: "0999" } });
    net.online = false;
    rerender(details());
    fireEvent.click(button("Save payment details"));
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toContain("You're offline");
    expect(save).not.toHaveBeenCalled();
    expect(field("GCash number").value).toBe("0999");
  });
});

const member = (patch: Partial<GroupMember>): GroupMember => ({
  id: "00000000-0000-4000-8000-000000000001",
  display_name: "Ana",
  user_id: "me",
  departed_at: null,
  group_id: GROUP,
  slug: "ana",
  share_token: "token",
  role: "owner",
  hide_payment_details: false,
  created_at: "",
  ...patch,
});
const ana = member({});
const ben = member({ id: "00000000-0000-4000-8000-000000000002", display_name: "Ben", user_id: "ben", role: "member" });
const carla = member({ id: CARLA, display_name: "Carla", user_id: null, role: "member" });
const dan = member({
  id: "00000000-0000-4000-8000-000000000004",
  display_name: "Dan",
  user_id: null,
  role: "member",
  departed_at: "2026-10-01T00:00:00Z",
});

describe("who gets the control in group settings", () => {
  const controls = (): string[] =>
    screen.queryAllByRole("button", { name: /^How to pay/ }).map((b) => b.getAttribute("aria-label") ?? "");
  function page(
    isAdminOrOwner: boolean,
    ownerId: string | null = "me",
    kind = "shared",
    members = [ana, ben, carla, dan],
  ): React.ReactElement {
    return (
      <GroupSettingsClient
        group={{ id: GROUP, name: "Trip", owner_user_id: ownerId, invite_code: "abc", share_token: "t", kind }}
        members={members}
        categories={[]}
        isOwner={false}
        isAdmin={isAdminOrOwner}
        isAdminOrOwner={isAdminOrOwner}
        currentUserId="me"
      />
    );
  }
  function settings(...args: Parameters<typeof page>): string[] {
    mount(page(...args));
    return controls();
  }

  it("admins get it only for current members without an account", () => {
    expect(settings(true)).toEqual(["How to pay Carla"]);
  });
  it("friend ledgers have it too, as on iPhone", () => {
    expect(settings(true, "me", "direct")).toEqual(["How to pay Carla"]);
  });
  it("other members don't get it", () => {
    expect(settings(false)).toEqual([]);
  });
  it("goes away once a refresh shows the member has an account", () => {
    const rerender = mount(page(true));
    expect(controls()).toEqual(["How to pay Carla"]);
    rerender(page(true, "me", "shared", [ana, ben, { ...carla, user_id: "carla" }, dan]));
    expect(controls()).toEqual([]);
  });
  it("nobody gets it in a read-only group", () => {
    expect(settings(true, null)).toEqual([]);
  });
});

describe("'Add payment details' beside someone who is owed money", () => {
  function hrefFor(who: GroupMember, canManageMembers: boolean): string | null {
    const balance: MemberBalance = {
      currency_code: "PHP",
      member_id: who.id,
      display_name: who.display_name,
      slug: who.slug,
      share_token: who.share_token,
      user_id: who.user_id,
      net_cents: 5000,
      owed_cents: 0,
      is_paid: false,
    };
    mount(
      <BalanceSummary
        members={[who]}
        balances={[balance]}
        currency="PHP"
        groupId={GROUP}
        groupName="Trip"
        origin=""
        currentUserId="me"
        canManageMembers={canManageMembers}
      />,
    );
    const row = screen.getAllByText(who.display_name)[0]?.parentElement;
    return row ? (within(row).queryByRole("link")?.getAttribute("href") ?? null) : null;
  }

  it("takes an admin to the member's details, not to their own", () => {
    expect(hrefFor(carla, true)).toBe(`/groups/${GROUP}/settings#members`);
  });
  it("is hidden from people who can't add them, and for departed members", () => {
    expect(hrefFor(carla, false)).toBeNull();
    cleanup();
    expect(hrefFor(dan, true)).toBeNull();
  });
  it("goes to my account settings beside me, and is hidden beside others with an account", () => {
    expect(hrefFor(ana, false)).toBe("/account/payment");
    cleanup();
    expect(hrefFor(ben, true)).toBeNull();
  });
});
