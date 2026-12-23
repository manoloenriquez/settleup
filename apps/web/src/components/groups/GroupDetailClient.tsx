"use client";

import { track } from "@/lib/analytics/client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { simplifyDebts, type CurrencyCode } from "@template/shared";
import { currencyOrPhp, formatCurrency } from "@/lib/currency";
import { computeInsights } from "@template/ai/insights";
import { Share2, Sparkles, ChevronRight } from "lucide-react";
import {
  useGroupRow,
  useGroupCurrencies,
  useMembersWithBalances,
  useExpensesInfinite,
  useExpenseSummaries,
  useGroupActivity,
  useCreditorProfiles,
  useCategoriesQuery,
  usePendingPaymentsQuery,
  usePaymentProfile,
} from "@/hooks/queries";
import { useCurrentUserId } from "@/hooks/useCurrentUser";
import dynamic from "next/dynamic";
import { usePendingExpenses, usePendingPaymentRecords } from "@/hooks/useOutboxPending";
import { PendingPayments } from "@/components/groups/PendingPayments";

// Deferred: pulls the ~200KB supabase Realtime client off the route's
// critical path — the subscription attaches moments after first paint.
const GroupRealtimeRefresher = dynamic(
  () => import("@/components/groups/GroupRealtimeRefresher").then((m) => m.GroupRealtimeRefresher),
  { ssr: false },
);
import { BudgetProgress } from "@/components/groups/BudgetProgress";
import { CurrencySwitcher } from "@/components/groups/CurrencySwitcher";
import { BalanceSummary } from "@/components/groups/BalanceSummary";
import { DebtSummary } from "@/components/groups/DebtSummary";
import { ActivityTimeline } from "@/components/groups/ActivityTimeline";
import { AddMemberForm } from "@/components/groups/AddMemberForm";
import { ExpenseList } from "@/components/groups/ExpenseList";
import { GroupDetailTabs } from "@/components/groups/GroupDetailTabs";
import { GroupHeader } from "@/components/groups/GroupHeader";
import { GroupSetupChecklist, setupChecklistIcons } from "@/components/groups/GroupSetupChecklist";
import { MemberAvatarRow } from "@/components/groups/MemberAvatarRow";
import { GroupFab } from "@/components/groups/GroupFab";
import { InsightsCurrencyNote, InsightsDashboard } from "@/components/groups/InsightsDashboard";
import { CategoryDonut } from "@/components/groups/charts/CategoryDonut";
import { SpendOverTime } from "@/components/groups/charts/SpendOverTime";
import { MemberPaidVsShare } from "@/components/groups/charts/MemberPaidVsShare";
import { SeedButton } from "@/components/groups/SeedButton";
import { CopyButton } from "@/components/groups/CopyButton";

const EXPENSES_PAGE_SIZE = 50;

function buildPaymentProfileText(
  profile: {
    payer_display_name?: string | null;
    gcash_name?: string | null;
    gcash_number?: string | null;
    bank_name?: string | null;
    bank_account_name?: string | null;
    bank_account_number?: string | null;
    notes?: string | null;
  } | null,
): string {
  if (!profile) return "";
  const lines: string[] = [];
  if (profile.payer_display_name) lines.push(profile.payer_display_name);
  if (profile.gcash_number) {
    lines.push(
      `Pay via GCash: ${profile.gcash_number}${profile.gcash_name ? ` (${profile.gcash_name})` : ""}`,
    );
  }
  if (profile.bank_name && profile.bank_account_number) {
    lines.push(
      `Or bank: ${profile.bank_name} ${profile.bank_account_number}${profile.bank_account_name ? ` (${profile.bank_account_name})` : ""}`,
    );
  }
  if (profile.notes) lines.push(profile.notes);
  return lines.join("\n");
}

type Props = {
  groupId: string;
  isDev: boolean;
};

export function GroupDetailClient({ groupId, isDev }: Props): React.ReactElement {
  const [showExpenseDialog, setShowExpenseDialog] = useState(false);
  const groupQ = useGroupRow(groupId);
  const currentUserIdOrNull = useCurrentUserId();
  const paymentProfileQ = usePaymentProfile();
  // Balances are per currency and never converted: the group's default
  // currency first, switchable when the group holds others.
  const defaultCurrency: CurrencyCode | undefined = groupQ.data
    ? currencyOrPhp(groupQ.data.default_currency_code)
    : undefined;
  const currenciesQ = useGroupCurrencies(groupId, defaultCurrency);
  const currencies: CurrencyCode[] =
    currenciesQ.data ?? (defaultCurrency ? [defaultCurrency] : []);
  const [chosenCurrency, setChosenCurrency] = useState<CurrencyCode | null>(null);
  const viewCurrency: CurrencyCode | undefined =
    chosenCurrency && currencies.includes(chosenCurrency) ? chosenCurrency : defaultCurrency;
  const balancesQ = useMembersWithBalances(groupId, viewCurrency);
  const expensesQ = useExpensesInfinite(groupId, EXPENSES_PAGE_SIZE);
  const summariesQ = useExpenseSummaries(groupId);
  const activityQ = useGroupActivity(groupId);
  const creditorProfilesQ = useCreditorProfiles(groupId, viewCurrency);
  const categoriesQ = useCategoriesQuery(groupId);
  const pendingPaymentsQ = usePendingPaymentsQuery(groupId);
  const pendingLocalExpenses = usePendingExpenses(groupId);
  const pendingLocalPayments = usePendingPaymentRecords(groupId);
  const pendingLocalCount = pendingLocalExpenses.length + pendingLocalPayments.length;

  const [linkCopied, setLinkCopied] = useState(false);
  const sharedKey = `tabkind:link-copied:${currentUserIdOrNull}:${groupId}`;
  useEffect(() => {
    try {
      setLinkCopied(localStorage.getItem(sharedKey) === "1");
    } catch {
      setLinkCopied(false);
    }
  }, [sharedKey]);
  function markLinkCopied(): void {
    track({ name: "public_link_copied", properties: { link_type: "group" } });
    setLinkCopied(true);
    try {
      localStorage.setItem(sharedKey, "1");
    } catch {
      /* Checklist remains complete for this visit. */
    }
  }

  const group = groupQ.data ?? null;
  // Never let a null user id accidentally match unclaimed members (user_id null).
  const currentUserId = currentUserIdOrNull ?? "";
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const paymentProfile = paymentProfileQ.data ?? null;
  const paymentProfileText = buildPaymentProfileText(paymentProfile);

  const memberRows = balancesQ.data ?? [];
  // While another currency loads, the previous rows stand in for the member
  // list only — never as balances in the newly chosen currency.
  const balances = memberRows.filter((b) => b.currency_code === viewCurrency);
  const creditorProfiles = creditorProfilesQ.data ?? [];
  const members = memberRows.map((b) => ({
    id: b.member_id,
    display_name: b.display_name,
    slug: b.slug,
    share_token: b.share_token,
    user_id: b.user_id,
    departed_at: b.departed_at ?? null,
    role: (b.role ?? "member") as "owner" | "admin" | "member",
    // Not part of the balance payload; nothing on this page reads it.
    hide_payment_details: false,
    group_id: groupId,
    created_at: "",
  }));
  const expensePages = expensesQ.data?.pages ?? [];
  const summaries = summariesQ.data ?? [];
  const totalExpenseCount = expensePages[expensePages.length - 1]?.count ?? summaries.length;
  const activities = activityQ.data ?? [];
  const categories = categoriesQ.data ?? [];

  // Members and balances still loading (or retrying): an empty list here would
  // read as "0 members" and "All settled", so keep the placeholder until they
  // arrive or definitively fail (the error state below handles failure).
  const balancesLoading = balancesQ.data === undefined && !balancesQ.isError;

  if (!group || !defaultCurrency || !viewCurrency || balancesLoading) {
    if (groupQ.isSuccess && !group) {
      // Settled: the row genuinely doesn't exist (or RLS hides it).
      return (
        <div className="mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center animate-fade-in">
          <h2 className="text-lg font-bold text-slate-900">Group not found</h2>
          <p className="mt-2 text-sm text-slate-500">
            This group doesn&apos;t exist or you&apos;re not a member of it.
          </p>
          <Link
            href="/groups"
            className="mt-5 inline-flex rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-700"
          >
            Back to your groups
          </Link>
        </div>
      );
    }
    // Cold cache: neutral placeholder while the group row loads.
    return (
      <div className="flex flex-col gap-6 animate-fade-in" aria-busy="true">
        <div className="h-8 w-48 rounded-xl bg-slate-100 animate-pulse" />
        <div className="h-40 rounded-3xl bg-slate-100 animate-pulse" />
        <div className="h-64 rounded-3xl bg-slate-100 animate-pulse" />
      </div>
    );
  }

  if (balancesQ.isError || expensesQ.isError || summariesQ.isError) {
    return (
      <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="font-semibold">The group ledger could not be loaded</h2>
        <p className="mt-2 text-sm">
          Check your connection and make sure the app is up to date. Your saved expenses have not
          changed.
        </p>
        <button
          type="button"
          className="mt-4 rounded-lg border border-amber-300 px-4 py-2 text-sm font-medium"
          onClick={() => {
            void balancesQ.refetch();
            void expensesQ.refetch();
            void summariesQ.refetch();
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const readOnly = group.owner_user_id === null;
  // A friend ledger always has exactly the two friends (the database refuses a
  // third member), so it offers no add-member or invite controls.
  const friendLedger = group.kind === "direct";
  // An admin can turn the group link off (on any device); then it is dead and
  // must not be offered. Older cached rows lack the field: treat as on.
  const linkOn = group.share_enabled !== false;
  const isOwner = group.owner_user_id === currentUserId;
  const currentMember = members.find((m) => m.user_id === currentUserId);
  const isAdminOrOwner = !readOnly && (isOwner || currentMember?.role === "admin");
  const debts = simplifyDebts(balances);
  // Group-wide aggregates come from the lightweight summaries (all rows), not
  // the paginated expense list — only those in the currency being viewed.
  const viewSummaries = summaries.filter((e) => e.currency_code === viewCurrency);
  const totalSpentCents = viewSummaries.reduce((sum, e) => sum + Math.max(0, e.amount_cents), 0);
  const budgetCurrency = currencyOrPhp(group.budget_currency_code ?? group.default_currency_code);
  // Charts and insights cover the group's default currency only.
  const insightSummaries = summaries.filter((e) => e.currency_code === defaultCurrency);
  const otherCurrencies = [
    ...new Set(summaries.map((e) => e.currency_code).filter((code) => code !== defaultCurrency)),
  ];
  const totalOutstandingCents = balances.reduce((sum, b) => sum + b.owed_cents, 0);
  const myNetCents = currentMember
    ? (balances.find((b) => b.member_id === currentMember.id)?.net_cents ?? 0)
    : 0;
  const settledPct =
    totalSpentCents > 0 ? Math.round((1 - totalOutstandingCents / totalSpentCents) * 100) : 100;

  // Charts tab data — pure computation from the all-rows summaries; the AI
  // summary stays on the dedicated insights page.
  const memberNameMap = new Map(members.map((m) => [m.id, m.display_name]));
  const insights = computeInsights(
    insightSummaries.map((e) => ({
      item_name: e.item_name,
      amount_cents: e.amount_cents,
      created_at: e.created_at,
      expense_date: e.expense_date,
      payer_names: (e.payers ?? []).map((p) => memberNameMap.get(p.member_id) ?? "Unknown"),
      category: e.category,
    })),
  );

  const isFullySettled = totalOutstandingCents === 0;
  const setupItems = [
    {
      label: "Add members",
      complete: members.length > 1,
      href: `/groups/${groupId}/settings#members`,
      icon: setupChecklistIcons.members,
    },
    {
      label: "Claim your profile",
      complete: Boolean(currentMember),
      href: `/groups/${groupId}/settings`,
      icon: setupChecklistIcons.claim,
    },
    ...(linkOn
      ? [
          {
            label: "Copy group balance link",
            complete: linkCopied,
            onCopied: markLinkCopied,
            copyText: `${origin}/g/${group.share_token}`,
            copyLabel: "Copy balance link",
            icon: setupChecklistIcons.share,
          },
        ]
      : []),
    {
      label: "Add first expense",
      complete: totalExpenseCount > 0,
      onClick: () => setShowExpenseDialog(true),
      icon: setupChecklistIcons.expense,
    },
  ];

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      {readOnly && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
          This group is read-only because its owner closed their account. Your shared expense
          history is preserved.
        </p>
      )}
      <GroupRealtimeRefresher groupId={groupId} />
      {/* Group header with breadcrumb + CTAs */}
      <GroupHeader
        readOnly={readOnly}
        groupId={groupId}
        groupName={group.name}
        memberCount={members.length}
        members={members}
        categories={categories}
        currentUserId={currentUserId}
        defaultCurrency={defaultCurrency}
        showExpenseDialog={showExpenseDialog}
        onShowExpenseDialogChange={setShowExpenseDialog}
      />

      {!readOnly && !friendLedger && <GroupSetupChecklist groupId={groupId} items={setupItems} />}

      {/* Member avatars */}
      <MemberAvatarRow
        groupId={groupId}
        members={members}
        currentUserId={currentUserId}
        canAdd={!readOnly && !friendLedger}
      />

      {/* Group balance card */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-500">
              Group balance{currencies.length > 1 ? ` in ${viewCurrency}` : ""}
            </p>
            <p
              className={`mt-1 text-3xl font-extrabold tracking-tight tabular-nums ${isFullySettled ? "text-emerald-600" : "text-slate-900"}`}
            >
              {isFullySettled ? "All settled" : formatCurrency(totalOutstandingCents, viewCurrency)}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {myNetCents > 0 ? (
                <>
                  You are owed{" "}
                  <span className="font-bold text-emerald-600">
                    {formatCurrency(myNetCents, viewCurrency)}
                  </span>
                </>
              ) : myNetCents < 0 ? (
                <>
                  You owe{" "}
                  <span className="font-bold text-rose-600">
                    {formatCurrency(-myNetCents, viewCurrency)}
                  </span>
                </>
              ) : (
                "You’re settled up"
              )}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
            {totalExpenseCount} expense{totalExpenseCount !== 1 ? "s" : ""}
          </span>
        </div>
        <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-brand-500 transition-all duration-300"
            style={{ width: `${Math.max(0, Math.min(100, settledPct))}%` }}
          />
        </div>
        <p className="mt-1.5 text-xs text-slate-400">
          {Math.max(0, Math.min(100, settledPct))}% settled
        </p>
        {currencies.length > 1 && (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <CurrencySwitcher
              currencies={currencies}
              value={viewCurrency}
              onChange={setChosenCurrency}
            />
          </div>
        )}
      </div>

      {/* Budget progress */}
      {group.budget_cents !== null && group.budget_cents > 0 && (
        <BudgetProgress
          budgetCents={group.budget_cents}
          currency={budgetCurrency}
          expenses={summaries}
        />
      )}

      {/* Share link — secondary, subtle */}
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <Share2 size={14} className="text-slate-400 shrink-0" />
          {linkOn ? (
            <p className="text-xs text-slate-400 truncate font-mono">
              {origin}/g/{group.share_token}
            </p>
          ) : (
            <p className="text-xs text-slate-500">
              Shared link is off.{" "}
              <Link href={`/groups/${groupId}/settings`} className="font-medium text-brand-600 hover:text-brand-800">
                Link settings
              </Link>
            </p>
          )}
        </div>
        <div className="flex gap-2 shrink-0">
          {isDev && <SeedButton />}
          {linkOn && (
            <CopyButton
              text={`${origin}/g/${group.share_token}`}
              label="Copy balance link"
              onCopied={markLinkCopied}
            />
          )}
        </div>
      </div>

      {/* Tabbed content: Expenses | Balances | Charts */}
      <GroupDetailTabs
        expensesContent={
          <ExpenseList
            readOnly={readOnly}
            members={members}
            categories={categories}
            currentUserId={currentUserId}
            isAdminOrOwner={isAdminOrOwner}
            groupId={groupId}
            pageSize={EXPENSES_PAGE_SIZE}
          />
        }
        balancesContent={
          <div className="flex flex-col gap-6">
            <CurrencySwitcher
              currencies={currencies}
              value={viewCurrency}
              onChange={setChosenCurrency}
            />
            {pendingLocalCount > 0 && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                {pendingLocalCount} pending offline {pendingLocalCount === 1 ? "change" : "changes"}{" "}
                not yet included in balances
              </p>
            )}
            <PendingPayments
              groupId={groupId}
              pending={pendingPaymentsQ.data ?? []}
              members={members}
              currentUserId={readOnly ? "" : currentUserId}
              isAdminOrOwner={isAdminOrOwner}
            />
            <DebtSummary
              key={`debts-${viewCurrency}`}
              readOnly={readOnly}
              debts={debts}
              currency={viewCurrency}
              groupId={groupId}
              groupName={group.name}
              balances={balances}
              origin={origin}
              currentMemberId={currentMember?.id ?? null}
            />
            <BalanceSummary
              key={`balances-${viewCurrency}`}
              readOnly={readOnly}
              members={members}
              balances={balances}
              currency={viewCurrency}
              groupId={groupId}
              groupName={group.name}
              paymentProfileText={paymentProfileText}
              origin={origin}
              creditorProfiles={creditorProfiles}
              currentUserId={currentUserId}
              canManageMembers={isAdminOrOwner}
            />
            <div className="border-t border-slate-100 pt-4">
              {!readOnly && !friendLedger && <AddMemberForm groupId={groupId} />}
            </div>
            <div className="border-t border-slate-100 pt-4">
              <ActivityTimeline activities={activities} />
            </div>
          </div>
        }
        chartsContent={
          <div className="flex flex-col gap-4">
            <InsightsCurrencyNote currency={defaultCurrency} otherCurrencies={otherCurrencies} />
            <div className="grid gap-4 lg:grid-cols-2">
              <CategoryDonut
                categories={insights.categories}
                totalAmountCents={insights.total_amount_cents}
                currency={defaultCurrency}
              />
              <SpendOverTime
                currency={defaultCurrency}
                points={insightSummaries.map((e) => ({
                  date: e.expense_date ?? e.created_at.slice(0, 10),
                  amount_cents: e.amount_cents,
                  currency_code: e.currency_code,
                }))}
              />
            </div>
            <MemberPaidVsShare
              currency={defaultCurrency}
              members={members.map((m) => ({ id: m.id, display_name: m.display_name }))}
              expenses={insightSummaries.map((e) => ({
                currency_code: e.currency_code,
                payers: e.payers,
                participants: e.participants,
              }))}
            />
            <InsightsDashboard insights={{ ...insights, llm_summary: null }} currency={defaultCurrency} />
            <Link
              href={`/groups/${groupId}/insights`}
              className="flex items-center justify-between rounded-2xl border border-brand-100 bg-brand-50/60 px-4 py-3 transition-colors hover:bg-brand-50"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-brand-700">
                <Sparkles size={15} />
                Full insights with AI summary
              </span>
              <ChevronRight size={16} className="text-brand-400" />
            </Link>
          </div>
        }
      />

      {!readOnly && <GroupFab onClick={() => setShowExpenseDialog(true)} />}
    </div>
  );
}
