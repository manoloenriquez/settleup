"use server";

import { createSettleUpDb } from "@/lib/supabase/settleup";
import { assertAuth, AuthError } from "@/lib/supabase/guards";
import type { ApiResponse } from "@template/shared";
import type { Database } from "@template/supabase";
import { z } from "zod";

/**
 * "How to pay them" details an organizer enters for a group member without an
 * account. The database decides who may write (group admins, and only while the
 * member has no account); shared pages label these as added by the organizer.
 */
export type MemberPaymentDetails = Pick<
  Database["settleup"]["Tables"]["member_payment_details"]["Row"],
  | "gcash_name"
  | "gcash_number"
  | "bank_name"
  | "bank_account_name"
  | "bank_account_number"
  | "notes"
  | "show_on_shared_links"
  | "share_full_numbers"
>;

const memberIdSchema = z.string().uuid("Invalid member.");

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .nullable()
    .transform((value) => value || null);

// Limits match the CHECK constraints on settleup.member_payment_details.
const detailsSchema = z
  .object({
    payer_display_name: optionalText("Name", 80),
    gcash_name: optionalText("Name on GCash", 80),
    gcash_number: optionalText("GCash number", 40),
    bank_name: optionalText("Bank", 80),
    bank_account_name: optionalText("Account name", 80),
    bank_account_number: optionalText("Account number", 40),
    notes: optionalText("Notes", 280),
    show_on_shared_links: z.boolean(),
    share_full_numbers: z.boolean(),
  })
  // Shared pages only show GCash with a number and a bank with both its name
  // and number; anything less would replace "Ask them how to pay" with a blank.
  .refine((d) => !d.bank_account_number || d.bank_name, {
    message: "Add the bank for this account number.",
  })
  .refine((d) => d.gcash_number || (d.bank_name && d.bank_account_number) || d.notes, {
    message: "Add a GCash number, a bank and account number, or a note on how to pay.",
  })
  .transform((d) => ({ ...d, share_full_numbers: d.show_on_shared_links && d.share_full_numbers }));

export type SaveMemberPaymentDetailsInput = z.input<typeof detailsSchema>;

const READ_ONLY = "This group is read-only.";

/** Says why the database refused, without passing raw database text through. */
function refusal(error: { code?: string; message: string }, verb: "change" | "remove"): string {
  if (error.code === "42501") {
    return error.message === READ_ONLY
      ? READ_ONLY
      : `Only group admins can ${verb} payment details for others.`;
  }
  // Raised both when the member has an account now and when they have left the group.
  if (error.code === "22023") {
    return "This person has their own Talli account or has left the group, so you can't change their payment details.";
  }
  return `Couldn't ${verb === "change" ? "save" : "remove"} the payment details. Try again.`;
}

/** Details already entered for this member, or null if there are none. */
export async function getMemberPaymentDetails(
  memberId: string,
): Promise<ApiResponse<MemberPaymentDetails | null>> {
  try {
    const parsed = memberIdSchema.safeParse(memberId);
    if (!parsed.success) return { data: null, error: "Invalid member." };

    await assertAuth();
    const supabase = await createSettleUpDb();
    const { data, error } = await supabase
      .schema("settleup")
      .from("member_payment_details")
      .select(
        "gcash_name, gcash_number, bank_name, bank_account_name, bank_account_number, notes, show_on_shared_links, share_full_numbers",
      )
      .eq("member_id", parsed.data)
      .maybeSingle();

    if (error) return { data: null, error: "Couldn't load the payment details." };
    return { data, error: null };
  } catch (e) {
    if (e instanceof AuthError) return { data: null, error: e.message };
    return { data: null, error: "Something went wrong." };
  }
}

/** Add or replace the details. Admins only, for members without an account. */
export async function saveMemberPaymentDetails(
  memberId: string,
  input: SaveMemberPaymentDetailsInput,
): Promise<ApiResponse<null>> {
  try {
    const parsed = z.object({ memberId: memberIdSchema, details: detailsSchema }).safeParse({
      memberId,
      details: input,
    });
    if (!parsed.success) {
      return { data: null, error: parsed.error.issues[0]?.message ?? "Invalid input." };
    }

    await assertAuth();
    const supabase = await createSettleUpDb();
    const { error } = await supabase.schema("settleup").rpc("upsert_member_payment_details", {
      p_member_id: parsed.data.memberId,
      p_details: parsed.data.details,
    });

    if (error) return { data: null, error: refusal(error, "change") };
    return { data: null, error: null };
  } catch (e) {
    if (e instanceof AuthError) return { data: null, error: e.message };
    return { data: null, error: "Something went wrong." };
  }
}

/** Remove the details; people who owe this member no longer see how to pay. Admins only. */
export async function deleteMemberPaymentDetails(memberId: string): Promise<ApiResponse<null>> {
  try {
    const parsed = memberIdSchema.safeParse(memberId);
    if (!parsed.success) return { data: null, error: "Invalid member." };

    await assertAuth();
    const supabase = await createSettleUpDb();
    const { error } = await supabase
      .schema("settleup")
      .rpc("delete_member_payment_details", { p_member_id: parsed.data });

    if (error) return { data: null, error: refusal(error, "remove") };
    return { data: null, error: null };
  } catch (e) {
    if (e instanceof AuthError) return { data: null, error: e.message };
    return { data: null, error: "Something went wrong." };
  }
}
