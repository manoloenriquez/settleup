import { beforeEach, describe, expect, it, vi } from "vitest";
import { memberPaymentInputSchema, memberPaymentRefusal, type MemberPaymentInput } from "../member-payment";

const { rpc, maybeSingle } = vi.hoisted(() => ({ rpc: vi.fn(), maybeSingle: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    schema: () => ({ rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }) }),
  },
}));

import { deleteMemberPaymentDetails, getMemberPaymentDetails, saveMemberPaymentDetails } from "@/services/sharing";

const blank: MemberPaymentInput = {
  payer_display_name: "Ana",
  gcash_name: "",
  gcash_number: "",
  bank_name: "",
  bank_account_name: "",
  bank_account_number: "",
  notes: "",
  show_on_shared_links: true,
  share_full_numbers: false,
};
const NOTHING_USABLE = "Add a GCash number, a bank and account number, or a note on how to pay.";

function problem(input: Partial<MemberPaymentInput>): string | undefined {
  return memberPaymentInputSchema.safeParse({ ...blank, ...input }).error?.issues[0]?.message;
}

describe("memberPaymentInputSchema", () => {
  it.each([
    ["an empty form", {}],
    ["only spaces", { gcash_number: "  ", notes: " \n" }],
    ["a GCash name without a number", { gcash_name: "Ana" }],
    ["a bank without an account number", { bank_name: "BPI", bank_account_name: "Ana" }],
  ])("refuses %s", (_label, input) => {
    expect(problem(input)).toBe(NOTHING_USABLE);
  });

  it("refuses an account number without a bank, even with GCash filled in", () => {
    expect(problem({ bank_account_number: "123", gcash_number: "0917" })).toBe("Add the bank for this account number.");
  });

  it.each([
    ["GCash", { gcash_number: "0917" }],
    ["bank", { bank_name: "BPI", bank_account_number: "123" }],
    ["note", { notes: "Pay in cash" }],
  ])("accepts %s on its own", (_label, input) => {
    expect(problem(input)).toBeUndefined();
  });

  it("names the field that is too long, at the database's limit", () => {
    expect(problem({ gcash_number: "1".repeat(40) })).toBeUndefined();
    expect(problem({ gcash_number: "1".repeat(41) })).toBe("GCash number must be 40 characters or fewer.");
    expect(problem({ notes: "x".repeat(281) })).toBe("Notes must be 280 characters or fewer.");
  });
});

describe("memberPaymentRefusal", () => {
  it("explains each refusal in plain words", () => {
    expect(memberPaymentRefusal({ code: "22023", message: "This person manages their own payment details." }, "change")).toContain(
      "has left the group",
    );
    expect(memberPaymentRefusal({ code: "42501", message: "This group is read-only." }, "change")).toBe("This group is read-only.");
    expect(memberPaymentRefusal({ code: "42501", message: "permission denied" }, "remove")).toBe(
      "Only group admins can remove payment details for others.",
    );
  });
});

describe("member payment service", () => {
  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ error: null });
    maybeSingle.mockReset();
  });

  it("does not reach the database with unusable details", async () => {
    expect(await saveMemberPaymentDetails("m1", blank)).toEqual({ data: null, error: NOTHING_USABLE });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends trimmed details, blanks as null, and no full numbers on hidden details", async () => {
    const res = await saveMemberPaymentDetails("m1", {
      ...blank,
      gcash_number: " 0917 ",
      show_on_shared_links: false,
      share_full_numbers: true,
    });
    expect(res).toEqual({ data: null, error: null });
    expect(rpc).toHaveBeenCalledWith("upsert_member_payment_details", {
      p_member_id: "m1",
      p_details: {
        payer_display_name: "Ana",
        gcash_name: null,
        gcash_number: "0917",
        bank_name: null,
        bank_account_name: null,
        bank_account_number: null,
        notes: null,
        show_on_shared_links: false,
        share_full_numbers: false,
      },
    });
  });

  it("never passes raw database text through", async () => {
    const error = { code: "XX000", message: 'relation "member_payment_details"' };
    rpc.mockResolvedValue({ error });
    maybeSingle.mockResolvedValue({ data: null, error });
    expect((await saveMemberPaymentDetails("m1", { ...blank, notes: "Cash" })).error).toBe("Couldn't save the payment details. Try again.");
    expect((await deleteMemberPaymentDetails("m1")).error).toBe("Couldn't remove the payment details. Try again.");
    expect((await getMemberPaymentDetails("m1")).error).toBe("Couldn't load the payment details.");
  });

  it("tells no details apart from a failed load", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await getMemberPaymentDetails("m1")).toEqual({ data: null, error: null });
  });
});
