import { useAtomValue } from "@effect/atom-react";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { usageAccessReadsLabel } from "@t3tools/client-runtime/state/usage-access";
import { AuthProvidersManageScope, type EnvironmentId } from "@t3tools/contracts";
import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitIssues,
  collectLimitPools,
  collectLimitSourceNotices,
  httpQuotaPool,
  type LimitAccount,
  type LimitIssueAccount,
  type LimitLine,
  limitLineKey,
  limitLineWarns,
  type LimitPool,
  type LimitSourceNotice,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import {
  describeLimitRow,
  formatResetsIn,
  limitCoverageText,
  limitLeadText,
  limitTimingText,
} from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { type ReactNode, use, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { ProviderIcon } from "../../components/ProviderIcon";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { m as resolveNow } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { formatUpcomingDay } from "../../lib/time";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { useStickyComposerModelSelection } from "../../state/use-composer-drafts";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { ResetCredits } from "./UsageLimitsSection";
import { useSaveUsageAccess } from "./useSaveUsageAccess";

const NOTE = "text-sm text-foreground-muted";

const driverLabel = (driver: LimitPool["driver"]) => providerClients.get(driver)?.label ?? driver;

function useUpcomingDay(now: number) {
  const locale = useFormattingLocale();
  return (at: number) => formatUpcomingDay(at, now, locale);
}

function Meter({ remaining, warn }: { readonly remaining: number; readonly warn: boolean }) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  return (
    <View className="h-1.5 overflow-hidden rounded-full bg-foreground/10">
      <View
        className={cn("h-full rounded-full", warn ? "bg-amber-500" : "bg-foreground/70")}
        style={{ width: `${usageLimitDisplayPercent(remaining, showUsed)}%` }}
      />
    </View>
  );
}

function RowTitle({
  icon,
  name,
  detail = null,
  remaining = null,
  warn = false,
  expanded = null,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly detail?: string | null;
  readonly remaining?: number | null;
  readonly warn?: boolean;
  /** Null when the row has nothing to open. */
  readonly expanded?: boolean | null;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const figure = cn(
    "font-t3-bold tabular-nums",
    warn ? "text-warning-foreground" : "text-foreground",
  );
  return (
    <View className="flex-row items-center gap-2">
      {icon}
      <View className="min-w-0 flex-1 flex-row items-baseline gap-2">
        <Text numberOfLines={1} className="shrink text-base font-t3-bold text-foreground">
          {name}
        </Text>
        {detail ? (
          <Text
            numberOfLines={1}
            className="min-w-0 text-sm text-foreground-muted"
            // Gives way before the name does.
            style={{ flexShrink: 100 }}
          >
            {detail}
          </Text>
        ) : null}
      </View>
      {remaining === null ? null : (
        <Text className="text-base text-foreground-muted">
          {showUsed ? (
            <T context="share of a usage limit that was spent">
              <Text className={figure}>
                <Var>{usageLimitDisplayPercent(remaining, true)}</Var>%
              </Text>{" "}
              used
            </T>
          ) : (
            <T context="share of a usage limit that remains">
              <Text className={figure}>
                <Var>{remaining}</Var>%
              </Text>{" "}
              left
            </T>
          )}
        </Text>
      )}
      {expanded === null ? null : (
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={12}
          tintColorClassName="accent-icon-subtle"
        />
      )}
    </View>
  );
}

function AccountEmail({ value }: { readonly value: string }) {
  const gt = useGT();
  const [revealed, setRevealed] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
      hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
      className="max-w-full self-start active:opacity-60"
      onPress={() => setRevealed((current) => !current)}
    >
      <Text numberOfLines={1} className={NOTE}>
        {revealed ? value : "••••••@••••••"}
      </Text>
    </Pressable>
  );
}

function Who({
  displayName,
  email,
  fallback,
  where,
}: {
  readonly displayName: string | null;
  readonly email: string | undefined;
  readonly fallback: string;
  readonly where: string;
}) {
  return (
    <View className="min-w-0 gap-0.5">
      {displayName || !email ? (
        <Text numberOfLines={1} className="text-sm font-t3-medium text-foreground">
          {displayName ?? fallback}
        </Text>
      ) : null}
      {email ? <AccountEmail key={email} value={email} /> : null}
      {where ? (
        <Text numberOfLines={1} className="text-xs text-foreground-muted">
          {where}
        </Text>
      ) : null}
    </View>
  );
}

function ChatGptUsageNote() {
  return (
    <T>
      T3 Code cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a Codex
      CLI subscription login to see limits here.
    </T>
  );
}

function ManageUsage({ url }: { readonly url: string }) {
  const gt = useGT();
  return <Button label={gt`Manage usage`} onPress={() => void tryOpenExternalUrl(url)} />;
}

function AllowAccess({ issue }: { readonly issue: LimitIssueAccount }) {
  const gt = useGT();
  const canAllow = useEnvironmentScope(
    issue.access?.environmentId ?? null,
    AuthProvidersManageScope,
  );
  const { saving, error, save } = useSaveUsageAccess();
  const access = issue.access;
  if (!access || !canAllow) return null;
  const ask = () =>
    Dialog.alert(
      resolveNow(msg("Show agent usage?")),
      `${driverLabel(issue.driver)}: ${usageAccessReadsLabel(issue.driver, resolveNow)}`,
      [
        { text: resolveNow(msg("Cancel")), style: "cancel" },
        {
          text: resolveNow(msg({ context: "button that grants usage access" })`Allow`),
          onPress: () => void save([{ ...access, driver: issue.driver, access: "allowed" }]),
        },
      ],
    );
  return (
    <>
      <Button
        label={gt({ context: "button that grants usage access" })`Allow`}
        loading={saving}
        onPress={ask}
      />
      {error ? <Text className="text-sm text-danger-foreground">{error}</Text> : null}
    </>
  );
}

function IssueState({
  issue,
  onRetry,
}: {
  readonly issue: LimitIssueAccount;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const external = issue.external;
  return (
    <View className="gap-2">
      <Text className={NOTE}>
        {issue.state === "needsAccess" ? (
          gt`Needs usage access`
        ) : issue.state === "failed" ? (
          (issue.message ?? gt`Couldn't read limits`)
        ) : external?.url === CHATGPT_USAGE_URL ? (
          <ChatGptUsageNote />
        ) : issue.state === "empty" ? (
          gt`No limits reported.`
        ) : (
          (issue.message ?? external?.label)
        )}
      </Text>
      {issue.state === "needsAccess" ? <AllowAccess issue={issue} /> : null}
      {issue.state === "failed" ? <Button label={gt`Retry`} onPress={onRetry} /> : null}
      {external ? <ManageUsage url={external.url} /> : null}
    </View>
  );
}

function LimitDetail({
  pool,
  line,
  now,
}: {
  readonly pool: LimitPool;
  readonly line: LimitLine;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const upcomingDay = useUpcomingDay(now);
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const remaining = line.window.remainingPercent;
  const amount = showUsed
    ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
    : gt`${{ remaining }}% left`;
  const lead = limitLeadText(line, m);
  const coverage = limitCoverageText(line, pool, m);
  return (
    <View accessible className="gap-2">
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
        <Text className="text-sm font-t3-medium text-foreground">{line.label}</Text>
        <Text className="text-sm tabular-nums text-foreground-muted">
          {limitTimingText(line.timing, now, upcomingDay, m)}
        </Text>
      </View>
      <Meter remaining={remaining} warn={limitLineWarns(line)} />
      <Text className={cn("text-sm", lead ? "text-warning-foreground" : "text-foreground-muted")}>
        {lead ? `${amount} · ${lead}` : amount}
      </Text>
      {coverage ? <Text className={NOTE}>{coverage}</Text> : null}
      {line.description ? <Text className={NOTE}>{line.description}</Text> : null}
    </View>
  );
}

function accountWhere(account: LimitAccount, showEnvironments: boolean) {
  return [
    account.plan,
    account.sourceLabel,
    showEnvironments
      ? account.environments.map((environment) => environment.label).join(", ")
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function AccountCredits({
  account,
  now,
}: {
  readonly account: LimitAccount;
  readonly now: number;
}) {
  const credits = account.limits.resetCredits;
  if (!account.redeem || !credits) return null;
  return (
    <ResetCredits
      environmentId={account.redeem.environmentId}
      input={account.redeem.input}
      credits={credits}
      now={now}
    />
  );
}

function AccountUsage({
  account,
  position,
  lines,
  fallbackName,
  showEnvironments,
  now,
  wide,
}: {
  readonly account: LimitAccount;
  /** Its place in the pool, which every limit's columns follow. */
  readonly position: number;
  readonly lines: readonly LimitLine[];
  readonly fallbackName: string;
  readonly showEnvironments: boolean;
  readonly now: number;
  readonly wide: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  return (
    <View className="gap-3 border-t border-foreground/10 pt-3">
      <View className={wide ? "flex-row items-start justify-between gap-6" : "gap-2"}>
        <View className={wide ? "min-w-0 flex-1" : undefined}>
          <Who
            displayName={account.displayName}
            email={account.email}
            fallback={fallbackName}
            where={accountWhere(account, showEnvironments)}
          />
        </View>
        <View className={wide ? "w-72 gap-1" : "gap-1"}>
          {lines.map((line) => {
            const window = line.window.columns[position]?.window;
            const remaining = window ? remainingPercent(window) : null;
            const resets =
              window && window.usedPercent > 0 ? formatResetsIn(window, now, m, "in") : null;
            return (
              <View
                key={limitLineKey(line)}
                accessible
                className="flex-row items-baseline justify-between gap-3"
              >
                <Text numberOfLines={1} className={cn(NOTE, "min-w-0 flex-1")}>
                  {line.label}
                </Text>
                {resets ? (
                  <Text className="text-xs tabular-nums text-foreground-muted">{resets}</Text>
                ) : null}
                <Text
                  className={cn(
                    "min-w-11 text-right text-sm tabular-nums",
                    remaining ? "font-t3-medium text-foreground" : "text-foreground-muted",
                  )}
                >
                  {remaining !== null
                    ? `${usageLimitDisplayPercent(remaining, showUsed)}%`
                    : line.window.kind === "monthly" && account.limits.zeroSpendCap
                      ? gt`$0 cap`
                      : "–"}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
      <AccountCredits account={account} now={now} />
    </View>
  );
}

const ROW = "border-foreground/10 px-4 py-4";

function LimitRow({
  icon,
  name,
  pool,
  issues,
  showEnvironments,
  now,
  onRetry,
  first,
  wide,
  defaultOpen = false,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly pool: LimitPool | null;
  readonly issues: readonly LimitIssueAccount[];
  readonly showEnvironments: boolean;
  readonly now: number;
  readonly onRetry: () => void;
  readonly first: boolean;
  readonly wide: boolean;
  readonly defaultOpen?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const upcomingDay = useUpcomingDay(now);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const row = pool ? describeLimitRow(pool, issues, now, upcomingDay, m) : null;
  const rowClass = cn(ROW, !first && "border-t");

  if (!pool || !row) {
    return (
      <View className={cn(rowClass, "gap-3")}>
        <RowTitle icon={icon} name={name} />
        {issues.length === 0 ? <Text className={NOTE}>{gt`No limits reported.`}</Text> : null}
        {issues.map((issue) => (
          <View key={issue.key} className="gap-2">
            {issues.length > 1 ? (
              <Who
                displayName={issue.displayName}
                email={issue.email}
                fallback={name}
                where={issue.where}
              />
            ) : null}
            <IssueState issue={issue} onRetry={onRetry} />
          </View>
        ))}
      </View>
    );
  }

  const { lines, headline, only, warn } = row;
  const remaining = headline.window.remainingPercent;
  const expanded = row.expandable && (toggled ?? defaultOpen);
  const notes = [...row.limitNotes, ...row.accountNotes];
  const head = (
    <>
      <RowTitle
        icon={icon}
        name={name}
        detail={row.detail}
        remaining={remaining}
        warn={warn}
        expanded={row.expandable ? expanded : null}
      />
      <Meter remaining={remaining} warn={warn} />
      {row.caption || notes.length > 0 ? (
        <View className="gap-1">
          {row.caption ? (
            <Text
              className={cn("text-sm", warn ? "text-warning-foreground" : "text-foreground-muted")}
            >
              {row.caption}
            </Text>
          ) : null}
          {notes.map((note) => (
            <Text
              key={note}
              className={cn(
                "text-sm",
                row.limitNotes.includes(note) ? "text-warning-foreground" : "text-foreground-muted",
              )}
            >
              {note}
            </Text>
          ))}
        </View>
      ) : null}
    </>
  );

  if (!row.expandable) {
    return (
      <View accessible className={cn(rowClass, "gap-2.5")}>
        {head}
      </View>
    );
  }

  const amount = showUsed
    ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
    : gt`${{ remaining }}% left`;
  return (
    <View className={cn("border-foreground/10", !first && "border-t")}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[name, row.detail, amount, row.caption, ...notes]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={{ expanded }}
        onPress={() => setToggled(!expanded)}
        className={cn(ROW, "gap-2.5 active:opacity-60")}
      >
        {head}
      </Pressable>
      {expanded ? (
        <View className="mx-4 gap-5 border-t border-foreground/10 pt-4 pb-5">
          {only && (only.email || only.displayName) ? (
            <Who
              displayName={only.displayName}
              email={only.email}
              fallback={name}
              where={accountWhere(only, showEnvironments)}
            />
          ) : null}
          {row.showLines
            ? lines.map((line) => (
                <LimitDetail key={limitLineKey(line)} pool={pool} line={line} now={now} />
              ))
            : null}
          {row.zeroCapNote ? <Text className={NOTE}>{row.zeroCapNote}</Text> : null}
          {row.externalLinks.map((link) => (
            <View key={link.url} className="gap-2">
              <Text className={NOTE}>
                {link.url === CHATGPT_USAGE_URL ? <ChatGptUsageNote /> : link.label}
              </Text>
              <ManageUsage url={link.url} />
            </View>
          ))}
          {only ? <AccountCredits account={only} now={now} /> : null}
          {row.multi ? (
            <View className="gap-3">
              <Text className="text-xs text-foreground-muted">
                {showUsed ? gt`% used by account` : gt`% left by account`}
              </Text>
              {pool.accounts.map((account, position) => (
                <AccountUsage
                  key={account.key}
                  account={account}
                  position={position}
                  lines={lines}
                  fallbackName={name}
                  showEnvironments={showEnvironments}
                  now={now}
                  wide={wide}
                />
              ))}
              {issues.map((issue) => (
                <View key={issue.key} className="gap-2 border-t border-foreground/10 pt-3">
                  <Who
                    displayName={issue.displayName}
                    email={issue.email}
                    fallback={name}
                    where={issue.where}
                  />
                  <IssueState issue={issue} onRetry={onRetry} />
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const sourceIcon = (
  <SymbolView name="server.rack" size={18} tintColorClassName="accent-icon-subtle" />
);

function SourceNoticeRow({
  notice,
  onRetry,
  first,
}: {
  readonly notice: LimitSourceNotice;
  readonly onRetry: () => void;
  readonly first: boolean;
}) {
  const gt = useGT();
  return (
    <View className={cn(ROW, "gap-2.5", !first && "border-t")}>
      <RowTitle icon={sourceIcon} name={notice.label} />
      <Text className={NOTE}>
        {notice.state === "error"
          ? notice.error
          : notice.state === "skipped"
            ? gt`No Codex, Claude, or Grok accounts. Skipped ${{ providers: notice.unreadProviders.join(", ") }}.`
            : gt`No accounts reported.`}
      </Text>
      {notice.state === "error" ? <Button label={gt`Retry`} onPress={onRetry} /> : null}
    </View>
  );
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  onRetry,
  wide = false,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly onRetry: () => void;
  readonly wide?: boolean;
}) {
  const gt = useGT();
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const lastPicked = useStickyComposerModelSelection()?.instanceId;
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const pools = collectLimitPools(collectLimitAccounts(selected), now);
  const issues = collectLimitIssues(selected);
  const quotaSources = collectHttpQuotaSources(selected);
  const sourceNotices = collectLimitSourceNotices(selected);
  const drivers = [
    ...new Set([...pools.map((pool) => pool.driver), ...issues.map((issue) => issue.driver)]),
  ];
  const openDriver = [...selected.values()]
    .flatMap((presentation) => presentation.serverConfig?.providers ?? [])
    .find((provider) => provider.instanceId === lastPicked)?.driver;
  const empty = drivers.length + quotaSources.length + sourceNotices.length === 0;
  return (
    <View className="gap-4">
      {failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3.5 py-3"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <Text className="min-w-0 flex-1 text-sm font-t3-medium text-warning-foreground">
            <T>
              <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last known
              values.
            </T>
          </Text>
        </View>
      ) : null}
      {empty && failedLabels.length === 0 ? (
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? gt`Select an environment to see limits.`
            : gt`No provider on the selected environments reports subscription limits.`}
        </Text>
      ) : null}
      {empty ? null : (
        <ListSection>
          {drivers.map((driver, index) => (
            <LimitRow
              key={driver}
              icon={<ProviderIcon provider={driver} size={18} />}
              name={driverLabel(driver)}
              pool={pools.find((pool) => pool.driver === driver) ?? null}
              issues={issues.filter((issue) => issue.driver === driver)}
              showEnvironments={selected.size > 1}
              now={now}
              onRetry={onRetry}
              first={index === 0}
              wide={wide}
              defaultOpen={driver === openDriver}
            />
          ))}
          {quotaSources.map((source, index) => (
            <LimitRow
              key={source.key}
              icon={sourceIcon}
              name={source.label}
              pool={httpQuotaPool(source, now)}
              issues={[]}
              showEnvironments={false}
              now={now}
              onRetry={onRetry}
              first={drivers.length + index === 0}
              wide={wide}
            />
          ))}
          {sourceNotices.map((notice, index) => (
            <SourceNoticeRow
              key={`notice:${notice.key}`}
              notice={notice}
              onRetry={onRetry}
              first={drivers.length + quotaSources.length + index === 0}
            />
          ))}
        </ListSection>
      )}
    </View>
  );
}
