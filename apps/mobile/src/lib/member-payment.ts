import { z } from "zod";

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .nullable()
    .transform((value) => value || null);

/**
 * Payment details an organizer enters for someone without an account.
 * Keep the rules and messages in step with web's
 * `apps/web/src/app/actions/member-payment-details.ts`. Limits match the CHECK
 * constraints on settleup.member_payment_details.
 */
export const memberPaymentInputSchema = z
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
  // and number; anything less would leave people without a way to pay.
  .refine((d) => !d.bank_account_number || d.bank_name, {
    message: "Add the bank for this account number.",
  })
  .refine((d) => d.gcash_number || (d.bank_name && d.bank_account_number) || d.notes, {
    message: "Add a GCash number, a bank and account number, or a note on how to pay.",
  })
  .transform((d) => ({ ...d, share_full_numbers: d.show_on_shared_links && d.share_full_numbers }));

export type MemberPaymentInput = z.input<typeof memberPaymentInputSchema>;

const READ_ONLY = "This group is read-only.";

/** Says why the database refused, without showing raw database text. */
export function memberPaymentRefusal(
  error: { code?: string; message: string },
  verb: "change" | "remove",
): string {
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
