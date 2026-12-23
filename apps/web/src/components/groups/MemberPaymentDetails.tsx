"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { toast } from "sonner";
import {
  deleteMemberPaymentDetails,
  getMemberPaymentDetails,
  saveMemberPaymentDetails,
  type MemberPaymentDetails as Details,
} from "@/app/actions/member-payment-details";
import { Button } from "@/components/ui/Button";
import { ContentDialog } from "@/components/ui/ContentDialog";
import { Input } from "@/components/ui/Input";
import { useOnline } from "@/hooks/useOnline";
import { invalidateGroupData } from "@/lib/query-keys";
import type { ApiResponse } from "@template/shared";

type Props = {
  groupId: string;
  memberId: string;
  memberName: string;
};

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; details: Details | null };

const OFFLINE = "You're offline. Connect to the internet and try again.";

type Busy = "save" | "remove" | null;

/** A dropped connection rejects the Server Action call itself; report it like any other failure. */
async function settle<T>(call: Promise<ApiResponse<T>>): Promise<ApiResponse<T>> {
  try {
    return await call;
  } catch {
    return { data: null, error: "Couldn't reach Talli. Check your connection and try again." };
  }
}

/**
 * "How to pay them" for a member without an account: lets an organizer add,
 * view, edit or remove the details. Same fields and defaults as the iPhone app.
 * Render it only for admins; the database refuses everyone else's changes.
 */
export function MemberPaymentDetails({ groupId, memberId, memberName }: Props): React.ReactElement {
  const router = useRouter();
  const queryClient = useQueryClient();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [busy, setBusy] = useState<Busy>(null);
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Bumped on every open, retry and close, so a late answer can't touch a newer dialog.
  const session = useRef(0);

  async function loadDetails(): Promise<void> {
    const current = ++session.current;
    setError(null);
    setOpen(true);
    if (!online) {
      setLoad({ status: "error", message: OFFLINE });
      return;
    }
    setLoad({ status: "loading" });
    const result = await settle(getMemberPaymentDetails(memberId));
    if (current !== session.current) return;
    setLoad(
      result.error !== null
        ? { status: "error", message: result.error }
        : { status: "ready", details: result.data },
    );
  }

  function close(): void {
    session.current += 1;
    setOpen(false);
  }

  function run(
    kind: Exclude<Busy, null>,
    call: () => Promise<ApiResponse<null>>,
    done: string,
  ): void {
    if (busy) return;
    if (!online) {
      setError(OFFLINE); // in the dialog: a toast would sit behind it
      return;
    }
    const current = session.current;
    setError(null);
    setBusy(kind); // outside the transition, so the button shows it at once
    startTransition(async () => {
      const result = await settle(call());
      setBusy(null);
      const stillOpen = current === session.current;
      if (result.error !== null) {
        if (stillOpen) setError(result.error);
        else toast.error(`${memberName}: ${result.error}`);
        return;
      }
      toast.success(done);
      if (stillOpen) close();
      invalidateGroupData(queryClient, groupId);
      router.refresh();
    });
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        leftIcon={CreditCard}
        onClick={() => void loadDetails()}
        disabled={busy !== null}
        aria-label={`How to pay ${memberName}`}
      >
        How to pay them
      </Button>
      <ContentDialog open={open} onClose={close} title={`How to pay ${memberName}`}>
        {open && load.status === "loading" && (
          <p role="status" className="py-6 text-center text-sm text-slate-500">
            Loading payment details…
          </p>
        )}
        {/* No form after a failed load: saving it would erase what's already there. */}
        {open && load.status === "error" && (
          <div role="alert" className="flex flex-col items-start gap-3 py-2">
            <p className="text-sm text-red-600">{load.message}</p>
            <Button variant="secondary" size="sm" onClick={() => void loadDetails()}>
              Try again
            </Button>
          </div>
        )}
        {open && load.status === "ready" && (
          <DetailsForm
            memberName={memberName}
            initial={load.details}
            busy={busy}
            error={error}
            onSave={(details) =>
              run(
                "save",
                () => saveMemberPaymentDetails(memberId, { ...details, payer_display_name: memberName }),
                "Payment details saved",
              )
            }
            onRemove={() =>
              run("remove", () => deleteMemberPaymentDetails(memberId), "Payment details removed")
            }
          />
        )}
      </ContentDialog>
    </>
  );
}

type DetailsFormProps = {
  memberName: string;
  initial: Details | null;
  busy: Busy;
  error: string | null;
  onSave: (details: Details) => void;
  onRemove: () => void;
};

function DetailsForm({
  memberName,
  initial,
  busy,
  error,
  onSave,
  onRemove,
}: DetailsFormProps): React.ReactElement {
  const id = useId();
  const [form, setForm] = useState({
    gcash_name: initial?.gcash_name ?? "",
    gcash_number: initial?.gcash_number ?? "",
    bank_name: initial?.bank_name ?? "",
    bank_account_name: initial?.bank_account_name ?? "",
    bank_account_number: initial?.bank_account_number ?? "",
    notes: initial?.notes ?? "",
  });
  const [showOnLinks, setShowOnLinks] = useState(initial?.show_on_shared_links ?? true);
  const [fullNumbers, setFullNumbers] = useState(initial?.share_full_numbers ?? false);
  // "kept" returns focus to the Remove button that the confirmation replaced.
  const [removal, setRemoval] = useState<"idle" | "confirming" | "kept">("idle");

  function field(name: keyof typeof form, maxLength: number) {
    return {
      id: `${id}-${name}`,
      value: form[name],
      maxLength,
      autoComplete: "off",
      disabled: busy !== null,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
        const { value } = e.target;
        setForm((prev) => ({ ...prev, [name]: value }));
      },
    };
  }

  function handleSubmit(e: React.FormEvent): void {
    e.preventDefault();
    onSave({
      ...form,
      show_on_shared_links: showOnLinks,
      share_full_numbers: showOnLinks && fullNumbers,
    });
  }

  return (
    <form method="post" onSubmit={handleSubmit} className="flex flex-col gap-5">
      <p className="text-sm text-slate-500">
        {memberName} doesn&apos;t have a Talli account. Add how they&apos;d like to be paid so people
        who owe them can pay without asking. Shared pages show these as added by the organizer.
      </p>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-semibold text-slate-700">GCash</legend>
        <Input label="Name on GCash" {...field("gcash_name", 80)} />
        <Input label="GCash number" inputMode="tel" {...field("gcash_number", 40)} />
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-semibold text-slate-700">Bank</legend>
        <Input label="Bank" placeholder="e.g. BDO, BPI" {...field("bank_name", 80)} />
        <Input label="Account name" {...field("bank_account_name", 80)} />
        <Input label="Account number" inputMode="numeric" {...field("bank_account_number", 40)} />
      </fieldset>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-notes`} className="text-sm font-medium text-slate-700">
          Notes (optional)
        </label>
        {/* A textarea, because notes written on the iPhone app can have line breaks. */}
        <textarea
          rows={2}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-50"
          {...field("notes", 280)}
        />
      </div>

      <fieldset className="flex flex-col gap-3" disabled={busy !== null}>
        <legend className="mb-2 text-sm font-semibold text-slate-700">Shared links</legend>
        <label className="flex items-center justify-between gap-4 text-sm font-medium text-slate-900">
          Show on shared links
          <input
            type="checkbox"
            role="switch"
            checked={showOnLinks}
            onChange={(e) => setShowOnLinks(e.target.checked)}
            className="h-5 w-5 accent-emerald-600"
          />
        </label>
        {showOnLinks && (
          <>
            <label className="flex items-center justify-between gap-4 text-sm font-medium text-slate-900">
              Show full account numbers
              <input
                type="checkbox"
                role="switch"
                checked={fullNumbers}
                onChange={(e) => setFullNumbers(e.target.checked)}
                className="h-5 w-5 accent-emerald-600"
              />
            </label>
            <p className="text-xs text-slate-500">
              {fullNumbers
                ? "Anyone with the link can see the full numbers, names and notes while this person is owed money."
                : "Anyone with the link sees only the last 4 digits of the numbers while this person is owed money. Names and notes always show in full."}
            </p>
          </>
        )}
      </fieldset>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      {removal === "confirming" ? (
        <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-3">
          <p id={`${id}-remove`} className="text-sm text-red-800">
            Remove these payment details? People who owe {memberName} will no longer see how to pay.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setRemoval("kept")}
              disabled={busy !== null}
              autoFocus
              aria-describedby={`${id}-remove`}
            >
              Keep
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={onRemove}
              isLoading={busy === "remove"}
              aria-describedby={`${id}-remove`}
            >
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          {initial ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-red-600 hover:bg-red-50 hover:text-red-700"
              onClick={() => setRemoval("confirming")}
              disabled={busy !== null}
              autoFocus={removal === "kept"}
            >
              Remove payment details
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" size="sm" isLoading={busy === "save"}>
            Save payment details
          </Button>
        </div>
      )}
    </form>
  );
}
