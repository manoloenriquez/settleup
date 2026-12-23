import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, maybeSingle, from, assertAuth, AuthError } = vi.hoisted(() => {
  class AuthError extends Error {}
  const maybeSingle = vi.fn();
  const eq = vi.fn(() => ({ maybeSingle }));
  return {
    rpc: vi.fn(),
    maybeSingle,
    from: vi.fn(() => ({ select: () => ({ eq }) })),
    assertAuth: vi.fn(),
    AuthError,
  };
});
vi.mock("@/lib/supabase/settleup", () => ({
  createSettleUpDb: async () => ({ schema: () => ({ rpc, from }) }),
}));
vi.mock("@/lib/supabase/guards", () => ({ assertAuth, AuthError }));

import {
  deleteMemberPaymentDetails,
  getMemberPaymentDetails,
  saveMemberPaymentDetails,
  type SaveMemberPaymentDetailsInput,
} from "../member-payment-details";

const MEMBER = "00000000-0000-4000-8000-000000000003";
const input = (patch: Partial<SaveMemberPaymentDetailsInput> = {}): SaveMemberPaymentDetailsInput => ({
  payer_display_name: "Carla",
  gcash_name: "",
  gcash_number: "0917 000 1111",
  bank_name: "",
  bank_account_name: "",
  bank_account_number: "",
  notes: "",
  show_on_shared_links: true,
  share_full_numbers: false,
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  assertAuth.mockResolvedValue({ id: "me" });
  rpc.mockResolvedValue({ data: {}, error: null });
});

describe("saveMemberPaymentDetails", () => {
  it("sends trimmed details, with blanks as null", async () => {
    const result = await saveMemberPaymentDetails(MEMBER, input({ gcash_name: "  Carla D. ", notes: "   " }));
    expect(result).toEqual({ data: null, error: null });
    expect(rpc).toHaveBeenCalledWith("upsert_member_payment_details", {
      p_member_id: MEMBER,
      p_details: {
        payer_display_name: "Carla",
        gcash_name: "Carla D.",
        gcash_number: "0917 000 1111",
        bank_name: null,
        bank_account_name: null,
        bank_account_number: null,
        notes: null,
        show_on_shared_links: true,
        share_full_numbers: false,
      },
    });
  });

  it("never shares full numbers when the details are off shared links", async () => {
    await saveMemberPaymentDetails(MEMBER, input({ show_on_shared_links: false, share_full_numbers: true }));
    expect(rpc.mock.calls[0]?.[1].p_details).toMatchObject({
      show_on_shared_links: false,
      share_full_numbers: false,
    });
  });

  it.each([
    ["a GCash number", {}],
    ["a bank and account number", { gcash_number: "", bank_name: "BPI", bank_account_number: "123456" }],
    ["only a note", { gcash_number: "", notes: "Cash is fine" }],
  ])("accepts %s", async (_, patch) => {
    expect((await saveMemberPaymentDetails(MEMBER, input(patch))).error).toBeNull();
    expect(rpc).toHaveBeenCalledOnce();
  });

  it.each([
    ["nothing filled in", { gcash_number: " " }, /Add a GCash number/],
    ["a GCash name alone", { gcash_number: "", gcash_name: "Carla" }, /Add a GCash number/],
    ["a bank without an account", { gcash_number: "", bank_name: "BPI" }, /Add a GCash number/],
    ["an account without a bank", { bank_account_number: "123456" }, /Add the bank/],
    ["a number that is too long", { gcash_number: "1".repeat(41) }, /GCash number must be 40/],
    ["notes that are too long", { notes: "x".repeat(281) }, /Notes must be 280/],
  ])("refuses %s before calling the database", async (_, patch, message) => {
    expect((await saveMemberPaymentDetails(MEMBER, input(patch))).error).toMatch(message);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses an invalid member id and malformed input", async () => {
    expect((await saveMemberPaymentDetails("nope", input())).error).toBe("Invalid member.");
    expect((await saveMemberPaymentDetails(MEMBER, null as never)).error).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", "Only group admins can add payment details for others.", "Only group admins can change payment details for others."],
    ["42501", "This group is read-only.", "This group is read-only."],
    [
      "22023",
      "This person manages their own payment details.",
      "This person has their own Talli account or has left the group, so you can't change their payment details.",
    ],
    ["XX000", "relation settleup.secret broke", "Couldn't save the payment details. Try again."],
  ])("explains a %s refusal (%s)", async (code, message, shown) => {
    rpc.mockResolvedValue({ data: null, error: { code, message } });
    expect(await saveMemberPaymentDetails(MEMBER, input())).toEqual({ data: null, error: shown });
  });

  it("needs a signed-in user and never throws", async () => {
    assertAuth.mockRejectedValueOnce(new AuthError("Authentication required."));
    expect((await saveMemberPaymentDetails(MEMBER, input())).error).toBe("Authentication required.");
    rpc.mockRejectedValueOnce(new Error("boom"));
    expect((await saveMemberPaymentDetails(MEMBER, input())).error).toBe("Something went wrong.");
  });
});

describe("getMemberPaymentDetails", () => {
  it("returns the details, or null when there are none", async () => {
    maybeSingle.mockResolvedValueOnce({ data: { gcash_number: "0917" }, error: null });
    expect(await getMemberPaymentDetails(MEMBER)).toEqual({ data: { gcash_number: "0917" }, error: null });
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await getMemberPaymentDetails(MEMBER)).toEqual({ data: null, error: null });
  });

  it("reports a failed load instead of passing it off as empty", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: "raw" } });
    expect((await getMemberPaymentDetails(MEMBER)).error).toBe("Couldn't load the payment details.");
  });

  it("needs a signed-in user", async () => {
    assertAuth.mockRejectedValue(new AuthError("Authentication required."));
    expect((await getMemberPaymentDetails(MEMBER)).error).toBe("Authentication required.");
    expect(from).not.toHaveBeenCalled();
  });
});

describe("deleteMemberPaymentDetails", () => {
  it("removes through the RPC and explains a refusal", async () => {
    expect((await deleteMemberPaymentDetails(MEMBER)).error).toBeNull();
    expect(rpc).toHaveBeenCalledWith("delete_member_payment_details", { p_member_id: MEMBER });
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "raw" } });
    expect((await deleteMemberPaymentDetails(MEMBER)).error).toBe(
      "Only group admins can remove payment details for others.",
    );
  });
});
