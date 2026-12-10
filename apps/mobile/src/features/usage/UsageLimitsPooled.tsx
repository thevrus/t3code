import { useAtomValue } from "@effect/atom-react";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { usageAccessReadsLabel } from "@t3tools/client-runtime/state/usage-access";
import { AuthProvidersManageScope, type EnvironmentId } from "@t3tools/contracts";
import {
  accountWindowWarns,
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitIssues,
  collectLimitPools,
  collectLimitSourceNotices,
  httpQuotaPool,
  type LimitAccount,
  limitAccountNames,
  limitIssueNeedsAttention,
  limitPlanName,
  type LimitIssueAccount,
  type LimitLine,
  limitLineKey,
  limitLineOnTrack,
  limitLineWarns,
  type LimitPool,
  type LimitPoolMember,
  type LimitSourceNotice,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import {
  describeLimitRow,
  formatResetsIn,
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

function ShareText({
  remaining,
  className,
}: {
  readonly remaining: number;
  readonly className: string;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  return showUsed ? (
    <T context="share of a usage limit that was spent">
      <Text className={className}>
        <Var>{usageLimitDisplayPercent(remaining, true)}</Var>%
      </Text>{" "}
      used
    </T>
  ) : (
    <T context="share of a usage limit that remains">
      <Text className={className}>
        <Var>{remaining}</Var>%
      </Text>{" "}
      left
    </T>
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
          <ShareText remaining={remaining} className={figure} />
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

function accountWhere(account: LimitAccount, showEnvironments: boolean) {
  return [
    account.plan ? limitPlanName(account.plan) : null,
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

const BLOCK = "gap-4 border-t border-foreground/10 py-4";

/** A titled block beside its accounts on a wide screen, above them on a phone. */
function Block({
  title,
  wide,
  children,
}: {
  readonly title: ReactNode;
  readonly wide: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View className={cn(BLOCK, wide && "flex-row gap-6")}>
      <View className={wide ? "w-44" : undefined}>{title}</View>
      <View className={cn("gap-4", wide && "min-w-0 flex-1 justify-center")}>{children}</View>
    </View>
  );
}

function AccountBar({
  window,
  name,
  now,
}: {
  readonly window: LimitPoolMember["window"];
  readonly name: string;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const remaining = remainingPercent(window);
  const percent = usageLimitDisplayPercent(remaining, showUsed);
  const warn = accountWindowWarns(window, now);
  return (
    <View
      accessible
      accessibilityLabel={[
        showUsed
          ? gt`${{ name }}: ${{ used: percent }}% used`
          : gt`${{ name }}: ${{ remaining }}% left`,
        formatResetsIn(window, now, m),
      ]
        .filter(Boolean)
        .join(", ")}
      className="gap-1.5"
    >
      <View className="flex-row items-baseline gap-1.5">
        <Text numberOfLines={1} className="min-w-0 shrink text-sm text-foreground">
          {name}
        </Text>
        <Text
          className={cn(
            "text-sm font-t3-bold tabular-nums",
            warn ? "text-warning-foreground" : "text-foreground",
          )}
        >
          {percent}%
        </Text>
        <Text className={cn(NOTE, "ml-auto pl-1.5 tabular-nums")}>
          {formatResetsIn(window, now, m, "refill")}
        </Text>
      </View>
      <Meter remaining={remaining} warn={warn} />
    </View>
  );
}

/** A limit's pooled share with each account's own. */
function LimitBlock({
  line,
  names,
  alone,
  now,
  wide,
}: {
  readonly line: LimitLine;
  readonly names: ReadonlyMap<string, string>;
  /** The provider's only account, whose bar needs no name. */
  readonly alone: boolean;
  readonly now: number;
  readonly wide: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const upcomingDay = useUpcomingDay(now);
  const { window } = line;
  const warn = limitLineWarns(line);
  const lead = limitLeadText(line, m);
  const timing = limitTimingText(line.timing, now, upcomingDay, m);
  return (
    <Block
      wide={wide}
      title={
        <View accessible className="gap-1">
          <Text className="text-sm font-t3-medium text-foreground">{line.label}</Text>
          <Text className={NOTE}>
            <ShareText
              remaining={window.remainingPercent}
              className={cn(
                "text-3xl font-t3-bold tabular-nums",
                warn ? "text-warning-foreground" : "text-foreground",
              )}
            />
          </Text>
          {lead ? (
            <Text className="text-sm text-warning-foreground">{lead}</Text>
          ) : limitLineOnTrack(line) ? (
            <Text className={NOTE}>{gt`On track`}</Text>
          ) : null}
          {timing ? <Text className={NOTE}>{timing}</Text> : null}
          {line.description ? <Text className={NOTE}>{line.description}</Text> : null}
        </View>
      }
    >
      {alone ? (
        <Meter remaining={window.remainingPercent} warn={warn} />
      ) : (
        window.columns.map(({ account, window: reported }) =>
          reported ? (
            <AccountBar
              key={account.key}
              window={reported}
              name={names.get(account.key)!}
              now={now}
            />
          ) : window.kind === "monthly" && account.limits.zeroSpendCap ? (
            <View key={account.key} accessible className="flex-row gap-1.5">
              <Text numberOfLines={1} className={cn(NOTE, "min-w-0 shrink")}>
                {names.get(account.key)}
              </Text>
              <Text className={NOTE}>{gt`$0 cap`}</Text>
            </View>
          ) : null,
        )
      )}
    </Block>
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
  const names = limitAccountNames([...(pool?.accounts ?? []), ...issues], name);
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
                displayName={names.get(issue.key)!}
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
      {!expanded && (row.caption || notes.length > 0) ? (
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
        <View className="mx-4">
          {issues.filter(limitIssueNeedsAttention).map((issue) => (
            <Block
              key={issue.key}
              wide={wide}
              title={
                <Who
                  displayName={names.get(issue.key)!}
                  email={issue.email}
                  fallback={name}
                  where={issue.where}
                />
              }
            >
              <IssueState issue={issue} onRetry={onRetry} />
            </Block>
          ))}
          {lines.map((line) => (
            <LimitBlock
              key={limitLineKey(line)}
              line={line}
              names={names}
              alone={only !== null}
              now={now}
              wide={wide}
            />
          ))}
          {row.zeroCapNote ? (
            <View className={BLOCK}>
              <Text className={NOTE}>{row.zeroCapNote}</Text>
            </View>
          ) : null}
          {row.externalLinks.map((link) => (
            <View key={link.url} className={BLOCK}>
              <Text className={NOTE}>
                {link.url === CHATGPT_USAGE_URL ? <ChatGptUsageNote /> : link.label}
              </Text>
              <ManageUsage url={link.url} />
            </View>
          ))}
          {!only || only.email || only.displayName || (only.redeem && only.limits.resetCredits) ? (
            <Block
              wide={wide}
              title={
                <Text className="text-sm font-t3-medium text-foreground">
                  {only ? gt`Account` : gt`Accounts`}
                </Text>
              }
            >
              {pool.accounts.map((account) => (
                <View key={account.key} className="gap-2">
                  <Who
                    displayName={only ? only.displayName : names.get(account.key)!}
                    email={account.email}
                    fallback={name}
                    // The row already names a lone account's plan.
                    where={accountWhere(
                      only ? { ...only, plan: undefined } : account,
                      showEnvironments,
                    )}
                  />
                  <AccountCredits account={account} now={now} />
                </View>
              ))}
              {issues
                .filter((issue) => !limitIssueNeedsAttention(issue))
                .map((issue) => (
                  <View key={issue.key} className="gap-2">
                    <Who
                      displayName={names.get(issue.key)!}
                      email={issue.email}
                      fallback={name}
                      where={issue.where}
                    />
                    <IssueState issue={issue} onRetry={onRetry} />
                  </View>
                ))}
            </Block>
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
