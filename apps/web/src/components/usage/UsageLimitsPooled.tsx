import { AuthProvidersManageScope } from "@t3tools/contracts";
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
  type LimitPool,
  limitLineKey,
  limitLineWarns,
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
import { T, Var, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ExternalLinkIcon, ServerIcon } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { ensureLocalApi } from "../../localApi";
import { cn } from "../../lib/utils";
import { formatUpcomingDay } from "../../timestampFormat";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getAppModalReturnThreadTarget } from "../sidebar/mainAppLocation";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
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
const NARROW_CELL = "@max-[30rem]:block @max-[30rem]:p-0 @max-[30rem]:text-start";
const FIRST_CELL = cn(
  "max-w-64 min-w-36 py-2 text-start align-top font-normal whitespace-normal",
  NARROW_CELL,
  "@max-[30rem]:max-w-none @max-[30rem]:basis-full",
);
const CELL = cn(
  "py-2 ps-3.5 text-end align-top font-normal whitespace-nowrap",
  NARROW_CELL,
  "@max-[30rem]:before:me-1 @max-[30rem]:before:text-muted-foreground @max-[30rem]:before:content-[attr(data-label)]",
);

function Meter({
  remaining,
  label,
  warn,
  decorative = false,
  className,
}: {
  readonly remaining: number;
  /** The surrounding row already says the percentage. */
  readonly decorative?: boolean;
  readonly label: string;
  readonly warn: boolean;
  readonly className?: string;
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
      className={cn("block overflow-hidden rounded-full bg-foreground/10", className)}
    >
      <span
        className={cn("block h-full rounded-full", warn ? "bg-warning" : "bg-foreground/70")}
        style={{ width: `${percent}%` }}
      />
    </span>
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
          {showUsed ? (
            <T context="share of a usage limit that was spent">
              <span className={figure}>
                <Var>{percent}</Var>%
              </span>{" "}
              used
            </T>
          ) : (
            <T context="share of a usage limit that remains">
              <span className={figure}>
                <Var>{percent}</Var>%
              </span>{" "}
              left
            </T>
          )}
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
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const remaining = line.window.remainingPercent;
  const amount = showUsed
    ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
    : gt`${{ remaining }}% left`;
  const lead = limitLeadText(line, m);
  const coverage = limitCoverageText(line, pool, m);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-sm font-medium break-words text-foreground">
          {line.label}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {limitTimingText(line.timing, now, upcomingDay, m)}
        </span>
      </div>
      <Meter
        remaining={remaining}
        label={line.label}
        warn={limitLineWarns(line)}
        className="h-1.5"
      />
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className={lead ? "text-warning-foreground" : undefined}>
          {lead ? `${amount} · ${lead}` : amount}
        </span>
        {coverage ? <span>{coverage}</span> : null}
      </div>
      {line.description ? (
        <p className="text-xs text-muted-foreground">{line.description}</p>
      ) : null}
    </div>
  );
}

function accountWhere(account: LimitAccount, showEnvironments: boolean): string {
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

const TABLE_ROW =
  "@max-[30rem]:flex @max-[30rem]:flex-wrap @max-[30rem]:gap-x-3.5 @max-[30rem]:gap-y-1";

function AccountsTable({
  pool,
  lines,
  issues,
  fallbackName,
  showEnvironments,
  now,
  onAllow,
  onRetry,
}: {
  readonly pool: LimitPool;
  readonly lines: readonly LimitLine[];
  readonly issues: readonly LimitIssueAccount[];
  readonly fallbackName: string;
  readonly showEnvironments: boolean;
  readonly now: number;
  readonly onAllow: (issue: LimitIssueAccount) => void;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const rowClass = cn("border-t border-border @max-[30rem]:py-2.5", TABLE_ROW);
  return (
    <div className="overflow-x-auto @max-[30rem]:overflow-visible">
      <table className="w-full min-w-max border-collapse text-xs @max-[30rem]:block @max-[30rem]:min-w-0">
        <thead className="text-muted-foreground @max-[30rem]:hidden">
          <tr>
            <th className={cn(FIRST_CELL, "pt-0")}>
              {showUsed ? gt`% used by account` : gt`% left by account`}
            </th>
            {lines.map((line) => (
              <th key={limitLineKey(line)} className={cn(CELL, "pt-0")}>
                {line.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="@max-[30rem]:block">
          {pool.accounts.map((account, position) => {
            const hasCredits = Boolean(account.redeem && account.limits.resetCredits);
            return (
              <Fragment key={account.key}>
                <tr className={cn(rowClass, hasCredits && "@max-[30rem]:pb-0")}>
                  <th scope="row" className={FIRST_CELL}>
                    <Who
                      displayName={account.displayName}
                      email={account.email}
                      fallback={fallbackName}
                      where={accountWhere(account, showEnvironments)}
                    />
                  </th>
                  {lines.map((line) => {
                    // A pool window's columns follow the pool's account order.
                    const window = line.window.columns[position]?.window;
                    const remaining = window ? remainingPercent(window) : null;
                    const resets =
                      window && window.usedPercent > 0
                        ? formatResetsIn(window, now, m, "in")
                        : null;
                    return (
                      <td
                        key={limitLineKey(line)}
                        data-label={line.label}
                        className={cn(
                          CELL,
                          remaining ? "text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {remaining !== null
                          ? `${usageLimitDisplayPercent(remaining, showUsed)}%`
                          : line.window.kind === "monthly" && account.limits.zeroSpendCap
                            ? gt`$0 cap`
                            : "–"}
                        {resets ? (
                          <span className="block text-2xs text-muted-foreground @max-[30rem]:ms-1 @max-[30rem]:inline">
                            {resets}
                          </span>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
                {hasCredits ? (
                  <tr className={TABLE_ROW}>
                    <td colSpan={lines.length + 1} className="p-0 @max-[30rem]:block">
                      <div className="pb-2 empty:hidden @max-[30rem]:pt-1 @max-[30rem]:pb-2.5">
                        <AccountCredits account={account} now={now} />
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
          {issues.map((issue) => (
            <tr key={issue.key} className={rowClass}>
              <th scope="row" className={FIRST_CELL}>
                <Who
                  displayName={issue.displayName}
                  email={issue.email}
                  fallback={fallbackName}
                  where={issue.where}
                />
              </th>
              <td colSpan={lines.length} className={cn(CELL, "text-start text-muted-foreground")}>
                {/* A long note wraps instead of widening the table. */}
                <span className={cn(NOTE, "@min-[30rem]:w-0 @min-[30rem]:min-w-full")}>
                  <IssueState issue={issue} onAllow={onAllow} onRetry={onRetry} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
                    displayName={issue.displayName}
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
      <Meter
        remaining={remaining}
        label={headline.label}
        warn={warn}
        decorative
        className="col-span-full h-1.5"
      />
      {caption ? (
        <span
          className={cn(
            "col-span-full text-xs",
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
            "col-span-full -mt-1 text-xs",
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
            "-mx-1 w-[calc(100%+0.5rem)] rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset hover:[&>svg]:text-foreground data-panel-open:[&>svg]:rotate-180",
          )}
        >
          {head}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="@container mb-4 flex flex-col gap-4 rounded-lg bg-foreground/4 p-4">
            {only && (only.email || only.displayName) ? (
              <Who
                displayName={only.displayName}
                email={only.email}
                fallback={name}
                where={accountWhere({ ...only, plan: undefined }, showEnvironments)}
              />
            ) : null}
            {row.showLines
              ? lines.map((line) => (
                  <LimitDetail key={limitLineKey(line)} pool={pool} line={line} now={now} />
                ))
              : null}
            {row.zeroCapNote ? <p className={NOTE}>{row.zeroCapNote}</p> : null}
            {row.externalLinks.map((link) => (
              <div key={link.url} className={NOTE}>
                <span className="min-w-0 break-words">
                  {link.url === CHATGPT_USAGE_URL ? <ChatGptUsageNote /> : link.label}
                </span>
                <ExternalUsageButton url={link.url} />
              </div>
            ))}
            {only ? <AccountCredits account={only} now={now} /> : null}
            {row.multi ? (
              <AccountsTable
                pool={pool}
                lines={lines}
                issues={issues}
                fallbackName={name}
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
