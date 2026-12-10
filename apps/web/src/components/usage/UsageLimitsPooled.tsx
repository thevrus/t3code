import { AuthProvidersManageScope } from "@t3tools/contracts";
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
  type LimitPool,
  type LimitPoolMember,
  limitLineKey,
  limitLineOnTrack,
  limitLineWarns,
  type LimitSourceNotice,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import {
  describeLimitRow,
  formatResetsIn,
  limitLeadText,
  limitTimingText,
} from "@t3tools/shared/usageLimitsCopy";
import { T, Var, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ExternalLinkIcon, ServerIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { ensureLocalApi } from "../../localApi";
import { cn } from "../../lib/utils";
import { formatUpcomingDay, formatUpcomingTimestamp } from "../../timestampFormat";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getAppModalReturnThreadTarget } from "../sidebar/mainAppLocation";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { UsageAccessDialog } from "./UsageAccessDialog";
import { ResetCredits } from "./UsageLimits";

function useUpcomingDay(now: number) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const locale = useFormattingLocale();
  return (at: number) => formatUpcomingDay(at, timestampFormat, now, locale);
}

const ROW =
  "grid w-full grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-3 gap-y-2 py-4 text-start";
const NOTE = "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground";
const CARD =
  "grid items-center gap-x-6 gap-y-4 rounded-lg border border-border/60 p-4 @min-[36rem]:grid-cols-[11rem_minmax(0,1fr)]";

function Meter({
  remaining,
  label,
  warn,
  decorative = false,
}: {
  readonly remaining: number;
  /** The surrounding row already says the percentage. */
  readonly decorative?: boolean;
  readonly label: string;
  readonly warn: boolean;
}) {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const percent = usageLimitDisplayPercent(remaining, showUsed);
  return (
    <span
      role="meter"
      aria-hidden={decorative || undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-label={
        showUsed
          ? gt`${{ label }}: ${{ used: percent }}% used`
          : gt`${{ label }}: ${{ remaining }}% left`
      }
      className="block h-1.5 w-full overflow-hidden rounded-full bg-foreground/10"
    >
      <span
        className={cn("block h-full rounded-full", warn ? "bg-warning" : "bg-foreground/70")}
        style={{ width: `${percent}%` }}
      />
    </span>
  );
}

function ShareText({
  percent,
  className,
}: {
  readonly percent: number;
  readonly className: string;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  return showUsed ? (
    <T context="share of a usage limit that was spent">
      <span className={className}>
        <Var>{percent}</Var>%
      </span>{" "}
      used
    </T>
  ) : (
    <T context="share of a usage limit that remains">
      <span className={className}>
        <Var>{percent}</Var>%
      </span>{" "}
      left
    </T>
  );
}

function RowTitle({
  icon,
  name,
  detail = null,
  remaining,
  warn = false,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly detail?: string | null;
  readonly remaining: number | null;
  readonly warn?: boolean;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const percent = remaining === null ? null : usageLimitDisplayPercent(remaining, showUsed);
  const figure = cn("font-semibold", warn ? "text-warning-foreground" : "text-foreground");
  return (
    <>
      <span
        className={cn(
          "flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground",
          percent === null && "col-span-full",
        )}
      >
        {icon}
        <span className="truncate">{name}</span>
        {detail ? (
          <span className="shrink-0 text-xs font-normal text-muted-foreground">{detail}</span>
        ) : null}
      </span>
      {percent === null ? null : (
        <span className="text-sm whitespace-nowrap text-muted-foreground">
          <ShareText percent={percent} className={figure} />
        </span>
      )}
    </>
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
  const gt = useGT();
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5 text-xs">
      {displayName || !email ? (
        <span className="max-w-full truncate text-foreground">{displayName ?? fallback}</span>
      ) : null}
      {email ? (
        <RedactedSensitiveText
          value={email}
          ariaLabel={gt`Toggle account email visibility`}
          revealTooltip={gt`Click to reveal email`}
          hideTooltip={gt`Click to hide email`}
          className="max-w-full truncate text-start"
        />
      ) : null}
      {where ? (
        <span className="max-w-full truncate text-2xs text-muted-foreground">{where}</span>
      ) : null}
    </span>
  );
}

/** One line of status text with the single action that resolves it. */
function IssueAction({
  text,
  label,
  onClick,
}: {
  readonly text: ReactNode;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <>
      <span className="min-w-0 break-words whitespace-normal">{text}</span>
      <Button size="xs" variant="outline" onClick={onClick}>
        {label}
      </Button>
    </>
  );
}

function IssueState({
  issue,
  onAllow,
  onRetry,
}: {
  readonly issue: LimitIssueAccount;
  readonly onAllow: (issue: LimitIssueAccount) => void;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const external = issue.external;
  const canAllow = useEnvironmentScope(
    issue.access?.environmentId ?? null,
    AuthProvidersManageScope,
  );
  return (
    <>
      {issue.state === "needsAccess" && !canAllow ? (
        <span>{gt`Needs usage access`}</span>
      ) : issue.state === "needsAccess" ? (
        <IssueAction
          text={gt`Needs usage access`}
          label={gt({ context: "button that grants usage access" })`Allow`}
          onClick={() => onAllow(issue)}
        />
      ) : issue.state === "failed" ? (
        <IssueAction
          text={issue.message ?? gt`Couldn't read limits`}
          label={gt`Retry`}
          onClick={onRetry}
        />
      ) : (
        <span className="min-w-0 break-words whitespace-normal">
          {external?.url === CHATGPT_USAGE_URL ? (
            <ChatGptUsageNote />
          ) : issue.state === "empty" ? (
            gt`No limits reported.`
          ) : (
            (issue.message ?? external?.label)
          )}
        </span>
      )}
      {external ? <ExternalUsageButton url={external.url} /> : null}
    </>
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

function ExternalUsageButton({ url }: { readonly url: string }) {
  const gt = useGT();
  return (
    <Button
      size="xs"
      variant="outline"
      onClick={() => void ensureLocalApi().shell.openExternal(url)}
    >
      {gt`Manage usage`}
      <ExternalLinkIcon aria-hidden="true" />
    </Button>
  );
}

function accountWhere(account: LimitAccount, showEnvironments: boolean): string {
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

/** One column per account in a wide panel, wrapping past three; one per line in a narrow one. */
function AccountColumns({
  count,
  className,
  children,
}: {
  readonly count: number;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid gap-x-6 @min-[36rem]:grid-cols-[repeat(var(--account-columns),minmax(0,1fr))]",
        className,
      )}
      style={{ "--account-columns": count === 4 ? 2 : Math.min(count, 3) } as CSSProperties}
    >
      {children}
    </div>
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
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const remaining = remainingPercent(window);
  const percent = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const windowLeft = timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`;
  const resetsAt = window.resetsAt
    ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)
    : null;
  const warn = accountWindowWarns(window, now);
  const bar = (
    <div
      role="img"
      aria-label={[
        showUsed
          ? gt`${{ name }}: ${{ used: percent }}% used`
          : gt`${{ name }}: ${{ remaining }}% left`,
        resetsAt ? gt`Resets ${{ resetsAt }}` : null,
        windowLeft,
      ]
        .filter(Boolean)
        .join(", ")}
      tabIndex={windowLeft || resetsAt ? 0 : undefined}
      className="-m-1 flex min-w-0 cursor-default flex-col gap-1.5 rounded-md p-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="flex items-baseline gap-1.5">
        <span className="min-w-0 truncate text-foreground">{name}</span>
        <span
          className={cn(
            "shrink-0 font-semibold",
            warn ? "text-warning-foreground" : "text-foreground",
          )}
        >
          {percent}%
        </span>
        <span className="ms-auto shrink-0 ps-1.5 text-muted-foreground">
          {formatResetsIn(window, now, m, "refill")}
        </span>
      </span>
      <Meter remaining={remaining} label={name} warn={warn} decorative />
    </div>
  );
  if (!windowLeft && !resetsAt) return bar;
  return (
    <SharedTooltipTrigger
      render={bar}
      label={
        <div className="flex flex-col gap-0.5">
          {resetsAt ? <span className="text-foreground">{gt`Resets ${{ resetsAt }}`}</span> : null}
          {windowLeft ? <span className="text-muted-foreground">{windowLeft}</span> : null}
        </div>
      }
    />
  );
}

/** A limit's pooled share beside each account's own. */
function LimitCard({
  line,
  names,
  alone,
  now,
}: {
  readonly line: LimitLine;
  readonly names: ReadonlyMap<string, string>;
  /** The provider's only account, whose bar needs no name. */
  readonly alone: boolean;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const upcomingDay = useUpcomingDay(now);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const { window } = line;
  const lead = limitLeadText(line, m);
  const warn = limitLineWarns(line);
  const timing = limitTimingText(line.timing, now, upcomingDay, m);
  return (
    <div role="group" aria-label={line.label} className={CARD}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium break-words text-foreground">{line.label}</span>
        <span className="text-sm text-muted-foreground">
          <ShareText
            percent={usageLimitDisplayPercent(window.remainingPercent, showUsed)}
            className={cn(
              "text-3xl font-semibold tracking-tight",
              warn ? "text-warning-foreground" : "text-foreground",
            )}
          />
        </span>
        {lead ? (
          <span className="text-xs text-warning-foreground">{lead}</span>
        ) : limitLineOnTrack(line) ? (
          <span className="text-xs text-muted-foreground">{gt`On track`}</span>
        ) : null}
        {timing ? <span className="text-xs text-muted-foreground">{timing}</span> : null}
      </div>
      {alone ? (
        <Meter remaining={window.remainingPercent} label={line.label} warn={warn} />
      ) : (
        <AccountColumns count={window.columns.length} className="gap-y-4">
          {window.columns.map((member) =>
            member.window ? (
              <AccountBar
                key={member.account.key}
                window={member.window}
                name={names.get(member.account.key)!}
                now={now}
              />
            ) : window.kind === "monthly" && member.account.limits.zeroSpendCap ? (
              <div
                key={member.account.key}
                className="flex min-w-0 gap-1.5 text-xs text-muted-foreground"
              >
                <span className="min-w-0 truncate">{names.get(member.account.key)}</span>
                <span className="shrink-0">{gt`$0 cap`}</span>
              </div>
            ) : (
              // Holds the account's column so its bars line up from limit to limit.
              <div key={member.account.key} aria-hidden className="@max-[36rem]:hidden" />
            ),
          )}
        </AccountColumns>
      )}
      {line.description ? (
        <p className="col-span-full text-xs text-muted-foreground">{line.description}</p>
      ) : null}
    </div>
  );
}

/** Whose login each bar is, plus the accounts that have no bars. */
function AccountsCard({
  accounts,
  issues,
  names,
  alone,
  showEnvironments,
  now,
  onAllow,
  onRetry,
}: {
  readonly accounts: readonly LimitAccount[];
  readonly issues: readonly LimitIssueAccount[];
  readonly names: ReadonlyMap<string, string>;
  readonly alone: boolean;
  readonly showEnvironments: boolean;
  readonly now: number;
  readonly onAllow: (issue: LimitIssueAccount) => void;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const title = alone ? gt`Account` : gt`Accounts`;
  return (
    <div role="group" aria-label={title} className={cn(CARD, "items-start")}>
      <span className="text-sm font-medium text-foreground">{title}</span>
      <div className="flex min-w-0 flex-col gap-3">
        <AccountColumns count={accounts.length} className="gap-y-3">
          {accounts.map((account) => (
            <div key={account.key} className="flex min-w-0 flex-col gap-1.5">
              <Who
                displayName={alone ? account.displayName : names.get(account.key)!}
                email={account.email}
                fallback={names.get(account.key)!}
                // The row already names a lone account's plan.
                where={accountWhere(
                  alone ? { ...account, plan: undefined } : account,
                  showEnvironments,
                )}
              />
              <AccountCredits account={account} now={now} />
            </div>
          ))}
        </AccountColumns>
        {issues.map((issue) => (
          <div key={issue.key} className="flex min-w-0 flex-col gap-1.5">
            <Who
              displayName={names.get(issue.key)!}
              email={issue.email}
              fallback={names.get(issue.key)!}
              where={issue.where}
            />
            <span className={NOTE}>
              <IssueState issue={issue} onAllow={onAllow} onRetry={onRetry} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function LimitRow({
  icon,
  name,
  pool,
  issues,
  showEnvironments,
  now,
  onRetry,
  defaultOpen = false,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly defaultOpen?: boolean;
  readonly pool: LimitPool | null;
  readonly issues: readonly LimitIssueAccount[];
  readonly showEnvironments: boolean;
  readonly now: number;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [askingKey, setAskingKey] = useState<string | null>(null);
  const upcomingDay = useUpcomingDay(now);
  const row = pool ? describeLimitRow(pool, issues, now, upcomingDay, m) : null;
  const names = limitAccountNames([...(pool?.accounts ?? []), ...issues], name);
  const onAllow = (issue: LimitIssueAccount) => setAskingKey(issue.key);
  const asked = issues.find((issue) => issue.key === askingKey);
  const accessDialog = asked?.access ? (
    <UsageAccessDialog
      prompts={[{ ...asked.access, environmentLabel: asked.where, driver: asked.driver }]}
      onOpenChange={(open) => {
        if (!open) setAskingKey(null);
      }}
    />
  ) : null;

  if (!pool || !row) {
    return (
      <section aria-label={name} className={ROW}>
        <RowTitle icon={icon} name={name} remaining={null} />
        <div className="col-span-full flex flex-col gap-1.5">
          {issues.length === 0 ? (
            <span className={NOTE}>{gt`No limits reported.`}</span>
          ) : (
            issues.map((issue) => (
              <div key={issue.key} className={NOTE}>
                {issues.length > 1 ? (
                  <Who
                    displayName={names.get(issue.key)!}
                    email={issue.email}
                    fallback={name}
                    where={issue.where}
                  />
                ) : null}
                <IssueState issue={issue} onAllow={onAllow} onRetry={onRetry} />
              </div>
            ))
          )}
        </div>
        {accessDialog}
      </section>
    );
  }

  const { lines, headline, only, warn, caption } = row;
  const remaining = headline.window.remainingPercent;

  const head = (
    <>
      <RowTitle icon={icon} name={name} detail={row.detail} remaining={remaining} warn={warn} />
      {row.expandable ? (
        <ChevronDownIcon
          aria-hidden
          className="size-4 text-muted-foreground transition-[rotate,color] duration-200 motion-reduce:transition-none"
        />
      ) : null}
      <span className="col-span-full">
        <Meter remaining={remaining} label={headline.label} warn={warn} decorative />
      </span>
      {caption ? (
        <span
          className={cn(
            "col-span-full text-xs in-data-panel-open:sr-only",
            warn ? "text-warning-foreground" : "text-muted-foreground",
          )}
        >
          {caption}
        </span>
      ) : null}
      {[...row.limitNotes, ...row.accountNotes].map((note) => (
        <span
          key={note}
          className={cn(
            "col-span-full -mt-1 text-xs in-data-panel-open:sr-only",
            row.limitNotes.includes(note) ? "text-warning-foreground" : "text-muted-foreground",
          )}
        >
          {note}
        </span>
      ))}
    </>
  );

  if (!row.expandable) {
    return (
      <section aria-label={name} className={ROW}>
        {head}
      </section>
    );
  }

  return (
    <section aria-label={name}>
      <Collapsible defaultOpen={defaultOpen}>
        <CollapsibleTrigger
          className={cn(
            ROW,
            "relative -mx-1 w-[calc(100%+0.5rem)] rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset hover:[&>svg]:text-foreground data-panel-open:[&>svg]:rotate-180",
          )}
        >
          {head}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="@container mb-4 flex flex-col gap-2.5">
            {issues.filter(limitIssueNeedsAttention).map((issue) => (
              <div key={issue.key} role="group" aria-label={names.get(issue.key)!} className={CARD}>
                <Who
                  displayName={names.get(issue.key)!}
                  email={issue.email}
                  fallback={name}
                  where={issue.where}
                />
                <span className={NOTE}>
                  <IssueState issue={issue} onAllow={onAllow} onRetry={onRetry} />
                </span>
              </div>
            ))}
            {lines.map((line) => (
              <LimitCard
                key={limitLineKey(line)}
                line={line}
                names={names}
                alone={only !== null}
                now={now}
              />
            ))}
            {row.zeroCapNote ? <p className={NOTE}>{row.zeroCapNote}</p> : null}
            {row.externalLinks.map((link) => (
              <div key={link.url} className={NOTE}>
                <span className="min-w-0 break-words">
                  {link.url === CHATGPT_USAGE_URL ? <ChatGptUsageNote /> : link.label}
                </span>
                <ExternalUsageButton url={link.url} />
              </div>
            ))}
            {!only ||
            only.email ||
            only.displayName ||
            (only.redeem && only.limits.resetCredits) ? (
              <AccountsCard
                accounts={pool.accounts}
                issues={issues.filter((issue) => !limitIssueNeedsAttention(issue))}
                names={names}
                alone={only !== null}
                showEnvironments={showEnvironments}
                now={now}
                onAllow={onAllow}
                onRetry={onRetry}
              />
            ) : null}
          </div>
        </CollapsiblePanel>
      </Collapsible>
      {accessDialog}
    </section>
  );
}

const sourceIcon = (
  <span className="flex size-5 shrink-0 items-center justify-center">
    <ServerIcon aria-hidden className="size-4 text-muted-foreground" />
  </span>
);

function SourceNoticeRow({
  notice,
  onRetry,
}: {
  readonly notice: LimitSourceNotice;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <section aria-label={notice.label} className={ROW}>
      <RowTitle icon={sourceIcon} name={notice.label} remaining={null} />
      <div className={cn(NOTE, "col-span-full")}>
        {notice.state === "error" ? (
          <IssueAction text={notice.error} label={gt`Retry`} onClick={onRetry} />
        ) : (
          <span className="min-w-0 break-words">
            {notice.state === "skipped"
              ? gt`No Codex, Claude, or Grok accounts. Skipped ${{ providers: notice.unreadProviders.join(", ") }}.`
              : gt`No accounts reported.`}
          </span>
        )}
      </div>
    </section>
  );
}

/** The provider of the thread this page opened over, or else the one last picked for a new thread. */
function useOpenThreadDriver(presentations: Parameters<typeof collectLimitAccounts>[0]) {
  const [target] = useState(getAppModalReturnThreadTarget);
  const threadRef = target?.kind === "server" ? target.threadRef : null;
  const thread = useQuietThreadShell(threadRef);
  const lastPicked = useComposerDraftStore((store) => store.stickyActiveProvider);
  const instanceId = thread?.modelSelection.instanceId ?? lastPicked;
  const searched =
    threadRef && thread
      ? [presentations.get(threadRef.environmentId)]
      : [...presentations.values()];
  return searched
    .flatMap((presentation) => presentation?.serverConfig?.providers ?? [])
    .find((provider) => provider.instanceId === instanceId)?.driver;
}

export function UsageLimitsPooled({
  presentations,
  now,
  onRetry,
}: {
  readonly presentations: Parameters<typeof collectLimitAccounts>[0];
  readonly now: number;
  readonly onRetry: () => void;
}) {
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const issues = collectLimitIssues(presentations);
  const quotaSources = collectHttpQuotaSources(presentations);
  const sourceNotices = collectLimitSourceNotices(presentations);
  const drivers = [
    ...new Set([...pools.map((pool) => pool.driver), ...issues.map((issue) => issue.driver)]),
  ];
  const openDriver = useOpenThreadDriver(presentations);
  const showEnvironments = presentations.size > 1;
  if (drivers.length === 0 && quotaSources.length === 0 && sourceNotices.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        <T>No provider on the selected environments reports subscription limits.</T>
      </p>
    );
  }
  return (
    <div className="-mt-4 divide-y divide-border tabular-nums">
      {drivers.map((driver) => {
        const label = providerClients.get(driver)?.label ?? String(driver);
        return (
          <LimitRow
            key={driver}
            icon={
              <ProviderInstanceIcon
                driverKind={driver}
                displayName={label}
                indicatorBackground="var(--background)"
                className="size-5"
                iconClassName="size-4 text-foreground/80"
              />
            }
            name={label}
            pool={pools.find((pool) => pool.driver === driver) ?? null}
            issues={issues.filter((issue) => issue.driver === driver)}
            showEnvironments={showEnvironments}
            now={now}
            onRetry={onRetry}
            defaultOpen={driver === openDriver}
          />
        );
      })}
      {quotaSources.map((source) => (
        <LimitRow
          key={source.key}
          icon={sourceIcon}
          name={source.label}
          pool={httpQuotaPool(source, now)}
          issues={[]}
          showEnvironments={false}
          now={now}
          onRetry={onRetry}
        />
      ))}
      {sourceNotices.map((notice) => (
        <SourceNoticeRow key={`notice:${notice.key}`} notice={notice} onRetry={onRetry} />
      ))}
    </div>
  );
}
