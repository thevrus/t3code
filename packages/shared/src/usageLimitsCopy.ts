import type {
  ProviderConsumeResetCreditInput,
  ServerProviderResetCredits,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { mFallback, msg, plural, part, type Msg } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  collectExternalUsageLinks as collectExternalUsageLinksWith,
  cursorUsageWindowDetails as cursorUsageWindowDetailsBase,
  type LimitIssueAccount,
  type LimitLine,
  type LimitPool,
  type LimitPresentations,
  limitLineWarns,
  limitRowDetails,
  providersWithLimits,
  type ResetCreditChoice,
  resetCountdown,
  summarizeLimitPool as summarizeLimitPoolWith,
  unshownFailedHubAccounts,
} from "./usageLimits.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const CURSOR_USAGE_WINDOW_COPY: Readonly<
  Record<string, { readonly label: string | Msg; readonly description: string }>
> = {
  totalPercentUsed: {
    label: msg({ context: "usage limit covering the whole plan" })`Overall`,
    description: msg("All usage on your plan this billing cycle."),
  },
  autoPercentUsed: {
    label: msg("Cursor Models"),
    description: msg("Grok, Composer, and Auto use this allowance."),
  },
  apiPercentUsed: {
    label: msg("Other Models"),
    description: msg("Usage allowance for third-party models such as Claude, GPT, and Gemini."),
  },
};

/** @public */
export function cursorUsageWindowDetails(id: string, pool: LimitPool, resolve: M = mFallback) {
  const details = cursorUsageWindowDetailsBase(id, pool);
  const copy = CURSOR_USAGE_WINDOW_COPY[id];
  if (!details || !copy) return details;
  return {
    ...details,
    label: details.label === null ? null : resolve(copy.label),
    description: details.description === undefined ? undefined : resolve(copy.description),
  };
}

/** @public */
export function collectExternalUsageLinks(
  presentations: LimitPresentations,
  resolve: M = mFallback,
) {
  return collectExternalUsageLinksWith(presentations, (provider, environment) =>
    resolve(msg`${{ provider }} on ${{ environment }}`),
  );
}

/** @public */
export function limitsNotice(
  limits: ServerProviderUsageLimits,
  resolve: M = mFallback,
): string | null {
  if (limits.needsUsageAccess) {
    return resolve(msg("Allow usage access to show this agent's limits."));
  }
  if (limits.unavailable?.reason === "unsupported") {
    return limits.unavailable.message ?? resolve(msg("This account has no subscription limits."));
  }
  if (limits.unavailable?.reason === "probeFailed") {
    return limits.unavailable.message ?? resolve(msg("Could not read limits."));
  }
  return limits.windows.length === 0 ? resolve(msg("No limits reported.")) : null;
}

/** @public */
export function collectLimitNotices(
  presentations: LimitPresentations,
  resolve: M = mFallback,
): readonly string[] {
  const label = (environmentLabel: string, subject: string) =>
    presentations.size > 1 ? `${environmentLabel} · ${subject}` : subject;
  const notices = new Set<string>();
  // A failed hub read needs no notice when another report already shows the account's row.
  const failedAccounts = unshownFailedHubAccounts(presentations);
  for (const presentation of presentations.values()) {
    const environmentLabel = presentation.entry.target.label;
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      const limits = provider.usageLimits;
      // A bare unsupported means the account has no limits; an external usage link shows its message.
      if (
        limits?.unavailable?.reason === "unsupported" &&
        (!limits.unavailable.message || limits.externalUsage)
      ) {
        continue;
      }
      const notice = limits ? limitsNotice(limits, resolve) : null;
      const name = provider.displayName?.trim() || String(provider.driver);
      if (notice) notices.add(`${label(environmentLabel, name)}: ${notice}`);
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.error) {
        notices.add(`${label(environmentLabel, source.label)}: ${source.error}`);
      } else if (source.accounts.length === 0 && source.unreadProviders?.length) {
        notices.add(
          resolve(
            msg`${{ source: label(environmentLabel, source.label) }}: No Codex, Claude, or Grok accounts. Skipped ${{ providers: source.unreadProviders.join(", ") }}.`,
          ),
        );
      } else if (
        (source.kind === "http" ? (source.quotaAccounts?.length ?? 0) : source.accounts.length) ===
        0
      ) {
        notices.add(
          resolve(msg`${{ source: label(environmentLabel, source.label) }}: No accounts reported.`),
        );
      }
      for (const account of source.accounts) {
        const name = failedAccounts.get(account);
        if (name === undefined) continue;
        const notice = limitsNotice(account.usageLimits, resolve);
        notices.add(`${label(environmentLabel, source.label)} · ${name}: ${notice}`);
      }
    }
  }
  return [...notices];
}

/** @public */
export function formatDuration(ms: number, resolve: M = mFallback): string {
  const remaining = Math.max(0, ms);
  const days = Math.floor(remaining / DAY);
  const hours = Math.floor((remaining % DAY) / HOUR);
  const minutes = Math.floor((remaining % HOUR) / MINUTE);
  if (days > 0) return resolve(hours > 0 ? msg`${{ days }}d ${{ hours }}h` : msg`${{ days }}d`);
  if (hours > 0) {
    return resolve(minutes > 0 ? msg`${{ hours }}h ${{ minutes }}m` : msg`${{ hours }}h`);
  }
  return resolve(msg`${{ minutes }}m`);
}

/**
 * A projection is a guess, so it reads in one unit.
 * @public
 */
export function formatRoughDuration(ms: number, resolve: M = mFallback): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return resolve(msg`${{ minutes }}m`);
  const hours = Math.round(ms / HOUR);
  if (hours < 24) return resolve(msg`${{ hours }}h`);
  return resolve(msg`${{ days: Math.round(ms / DAY) }}d`);
}

/**
 * What needs attention about a limit, if anything.
 * @public
 */
export function limitLeadText(line: LimitLine, resolve: M = mFallback): string | null {
  if (line.lead === null) return null;
  if (line.lead.kind === "runsOut") {
    const duration = formatRoughDuration(line.lead.inMs, resolve);
    return resolve(msg`Runs out in about ${{ duration }}`);
  }
  const count = line.window.members.length;
  if (count === 1) return resolve(msg("Limit reached"));
  if (!line.partial) return resolve(msg("Every account is at its limit"));
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`Limit reached on the ${{ count }} account that has it`,
        other: part`Limit reached on all ${{ count }} accounts that have it`,
      },
    )}`,
  );
}

/**
 * Counts down to a reset within a day and names the day of a later one. `upcomingDay` formats a
 * time in the client's clock and locale, or returns null when it is less than a day away.
 * @public
 */
export function limitTimingText(
  timing: LimitLine["timing"],
  now: number,
  upcomingDay: (at: number) => string | null,
  resolve: M = mFallback,
): string | null {
  if (timing === null) return null;
  if (timing.kind === "refill") {
    const percent = timing.restoresPercent;
    const day = upcomingDay(timing.at);
    return resolve(
      day
        ? msg`+${{ percent }}% on ${{ day }}`
        : msg`+${{ percent }}% in ${{ duration: formatDuration(timing.at - now, resolve) }}`,
    );
  }
  if (timing.countdown.kind === "now") return resolve(msg("Resets now"));
  if (timing.countdown.kind === "momentarily") return resolve(msg("Resets momentarily"));
  const day = upcomingDay(now + timing.countdown.ms);
  return resolve(
    day
      ? msg`Resets ${{ day }}`
      : msg`Resets in ${{ duration: formatDuration(timing.countdown.ms, resolve) }}`,
  );
}

/**
 * Which accounts have a limit that only some of them report.
 * @public
 */
export function limitCoverageText(
  line: LimitLine,
  pool: LimitPool,
  resolve: M = mFallback,
): string | null {
  if (!line.partial) return null;
  const count = line.window.members.length;
  const total = pool.accounts.length;
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} of ${{ total }} accounts has this limit`,
        other: part`${{ count }} of ${{ total }} accounts have this limit`,
      },
    )}`,
  );
}

/**
 * Everything a provider's row says, or null when no limit can lead it.
 * @public
 */
export function describeLimitRow(
  pool: LimitPool,
  issues: readonly LimitIssueAccount[],
  now: number,
  upcomingDay: (at: number) => string | null,
  resolve: M = mFallback,
) {
  const summary = summarizeLimitPoolWith(pool, now, (id, source) =>
    cursorUsageWindowDetails(id, source, resolve),
  );
  const { lines, headline, alerts, spentAccounts } = summary;
  if (!headline) return null;
  const { multi, needAccess, failed, banked, zeroCapAccounts, externalLinks, expandable } =
    limitRowDetails(pool, summary, issues);
  const only = multi ? null : (pool.accounts[0] ?? null);
  const count = pool.accounts.length + issues.length;
  const lead = limitLeadText(headline, resolve);
  const onTrack = headline.window.onTrack && alerts.length === 0 && spentAccounts === 0;
  const untouched = !lead && headline.window.remainingPercent === 100;

  const limitNotes = alerts.map((alert) =>
    resolve(msg`${{ label: alert.label }}: ${{ status: limitLeadText(alert, resolve) }}`),
  );
  if (spentAccounts) {
    limitNotes.push(
      resolve(
        msg`${plural(
          { count: spentAccounts },
          {
            one: part`${{ count: spentAccounts }} of ${{ total: pool.accounts.length }} accounts has reached a limit`,
            other: part`${{ count: spentAccounts }} of ${{ total: pool.accounts.length }} accounts have reached a limit`,
          },
        )}`,
      ),
    );
  }
  const accountNotes: string[] = [];
  if (needAccess) {
    accountNotes.push(
      resolve(
        msg`${plural(
          { count: needAccess },
          {
            one: part`${{ count: needAccess }} account needs usage access`,
            other: part`${{ count: needAccess }} accounts need usage access`,
          },
        )}`,
      ),
    );
  }
  if (failed) {
    accountNotes.push(
      resolve(
        msg`${plural(
          { count: failed },
          {
            one: part`Couldn't read ${{ count: failed }} account`,
            other: part`Couldn't read ${{ count: failed }} accounts`,
          },
        )}`,
      ),
    );
  }
  if (banked && limitNotes.length === 0 && accountNotes.length === 0) {
    accountNotes.push(
      resolve(
        msg`${plural(
          { count: banked },
          {
            one: part`${{ count: banked }} reset banked`,
            other: part`${{ count: banked }} resets banked`,
          },
        )}`,
      ),
    );
  }
  return {
    lines,
    headline,
    multi,
    only,
    externalLinks,
    expandable,
    warn: limitLineWarns(headline),
    /** The plan of a lone account, or how many accounts there are. */
    detail: only
      ? (only.plan ?? null)
      : resolve(
          msg`${plural(
            { count },
            { one: part`${{ count }} account`, other: part`${{ count }} accounts` },
          )}`,
        ),
    caption: [
      lines.length > 1 || multi ? headline.label : null,
      lead ?? (onTrack ? resolve(msg("On track")) : null),
      limitTimingText(headline.timing, now, upcomingDay, resolve) ??
        (untouched ? resolve(msg("Nothing used yet")) : null),
    ]
      .filter(Boolean)
      .join(" · "),
    /** Limits in trouble beside the headline. Two limits can share a label. */
    limitNotes: [...new Set(limitNotes)],
    accountNotes,
    zeroCapNote: !zeroCapAccounts
      ? null
      : multi
        ? resolve(
            msg`${plural(
              { count: zeroCapAccounts },
              {
                one: part`Extra usage is capped at $0 on ${{ count: zeroCapAccounts }} account.`,
                other: part`Extra usage is capped at $0 on ${{ count: zeroCapAccounts }} accounts.`,
              },
            )}`,
          )
        : resolve(msg("Extra usage is capped at $0.")),
    /** The row already says everything a lone plain limit would repeat. */
    showLines: lines.length > 1 || headline.partial || headline.description !== undefined,
  };
}

/** @public */
export function resetCreditChoices(
  credits: ServerProviderResetCredits,
  input: ProviderConsumeResetCreditInput,
  now: number,
  compact = false,
  resolve: M = mFallback,
): ReadonlyArray<ResetCreditChoice> {
  const expiresIn = (at: string | undefined) =>
    at ? formatDuration(Date.parse(at) - now, resolve) : null;
  if (credits.options && "instanceId" in input) {
    return credits.options.map((option) => {
      const expires = expiresIn(option.expiresAt);
      const values = { label: option.label, count: option.availableCount };
      return {
        key: option.creditId,
        summary: expires
          ? resolve(
              msg`${{ label: values.label }} · ${{ count: values.count }} left · expires in ${{ expires }}`,
            )
          : resolve(msg`${{ label: values.label }} · ${{ count: values.count }} left`),
        actionLabel: resolve(msg({ context: "button that redeems a reset credit" })`Use`),
        confirmDescription: resolve(
          msg`${{ label: option.label }}: ${{ description: option.description }} This cannot be undone.`,
        ),
        availableCount: option.availableCount,
        input: { ...input, creditId: option.creditId },
      };
    });
  }
  const count = credits.availableCount;
  const expires = expiresIn(credits.nextExpiresAt);
  return [
    {
      key: "next",
      summary:
        count === 0
          ? resolve(msg("No reset credits banked"))
          : compact
            ? expires
              ? resolve(msg`${{ count }} banked · expires in ${{ expires }}`)
              : resolve(msg`${{ count }} banked`)
            : expires
              ? resolve(
                  msg`${plural(
                    { count },
                    {
                      one: part`${{ count }} reset credit banked · next expires in ${{ expires }}`,
                      other: part`${{ count }} reset credits banked · next expires in ${{ expires }}`,
                    },
                  )}`,
                )
              : resolve(
                  msg`${plural(
                    { count },
                    {
                      one: part`${{ count }} reset credit banked`,
                      other: part`${{ count }} reset credits banked`,
                    },
                  )}`,
                ),
      actionLabel: resolve(msg("Use reset")),
      confirmDescription: resolve(
        msg(
          "This redeems one credit on your account and clears the current rate-limit windows. It cannot be undone.",
        ),
      ),
      availableCount: count,
      input,
    },
  ];
}

/**
 * `full` reads "resets in 2h 5m", `in` reads "in 2h 5m", `refill` reads "↻ 2h 5m".
 * @public
 */
export function formatResetsIn(
  window: ServerProviderUsageWindow,
  now: number,
  resolve: M = mFallback,
  style: "full" | "in" | "refill" = "full",
): string | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  if (countdown.kind === "now") return resolve(msg("resets now"));
  if (countdown.kind === "momentarily") return resolve(msg("Resets momentarily"));
  const duration = formatDuration(countdown.ms, resolve);
  if (style === "in") {
    return resolve(msg({ context: "time until a usage window resets" })`in ${{ duration }}`);
  }
  if (style === "refill") return resolve(msg`↻ ${{ duration }}`);
  return resolve(msg`resets in ${{ duration }}`);
}
