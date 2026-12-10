import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  UsageLimitSourceId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  accountWindowWarns,
  limitAccountNames,
  limitPlanName,
  limitLineOnTrack,
  type LimitAccount,
  type LimitIssueAccount,
  collectProviderUsageLimits,
  sameUsageLimitCommandCoverage,
  withUsageLimitsCommands,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitIssues,
  collectLimitPools,
  collectLimitSourceNotices,
  httpQuotaPool,
  isModelScopedWindow,
  limitRowDetails,
  summarizeLimitPool,
  elapsedShare,
  exhaustedUsageWindow,
  paceOf,
  paceRemainingPercent,
  usageLimitDisplayPercent,
  resolveNewThreadModelSelection,
  unshownFailedHubAccounts,
} from "./usageLimits.ts";
import { describeLimitRow } from "./usageLimitsCopy.ts";

const now = Date.parse("2026-09-03T12:00:00.000Z");

const window = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;

function provider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-09-03T11:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("new thread model fallback", () => {
  const selection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.1-sol" };
  const fallback = { instanceId: ProviderInstanceId.make("claude"), model: "claude-fable-5-1" };
  const limited = provider({
    usageLimits: {
      checkedAt: "2026-09-03T11:00:00.000Z",
      windows: [{ ...window, usedPercent: 100 }],
    },
  });
  const available = provider({
    instanceId: fallback.instanceId,
    driver: ProviderDriverKind.make("claudeAgent"),
  });

  const defaults = {
    defaultSelection: selection,
    fallbackSelection: fallback,
    providers: [limited, available],
    now,
  };
  it.each([
    ["exhausted default", {}, fallback],
    ["explicit selection", { explicitSelection: selection }, selection],
    ["expired window", { now: Date.parse("2026-09-04T00:00:00Z") }, selection],
    [
      "environment disabled",
      {
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          providerInstances: {
            [fallback.instanceId]: { driver: available.driver, enabled: false, config: {} },
          },
        },
      },
      selection,
    ],
  ] as const)("resolves %s", (_name, overrides, expected) => {
    expect(resolveNewThreadModelSelection({ ...defaults, ...overrides }).selection).toEqual(
      expected,
    );
  });
  it.each([
    { enabled: false },
    { auth: { status: "unauthenticated" as const } },
    { usageLimits: limited.usageLimits },
  ])("rejects an unusable fallback: %j", (overrides) => {
    expect(
      resolveNewThreadModelSelection({
        ...defaults,
        providers: [limited, { ...available, ...overrides }],
      }).selection,
    ).toEqual(selection);
  });
  it.each([undefined])("treats an unknown reset as exhausted: %s", (resetsAt) => {
    expect(
      exhaustedUsageWindow(
        provider({
          usageLimits: {
            checkedAt: limited.checkedAt,
            windows: [{ ...window, usedPercent: 100, resetsAt }],
          },
        }),
        now,
      ),
    ).toBeDefined();
  });
  it.each([
    ["cursor", ["autoPercentUsed"], "claude-opus-5-5", false, undefined, undefined],
    ["cursor", ["autoPercentUsed"], "composer-2.5", false, undefined, undefined],
    ["cursor", ["autoPercentUsed", "apiPercentUsed"], "composer-2.5", true, undefined, undefined],
    ["codex", ["individual"], "gpt-5.5", true, undefined, undefined],
    ["antigravity", ["3p-5h"], "gemini-4-carbon", false, undefined, undefined],
    ["antigravity", ["3p-5h"], "claude-opus-5-5", true, undefined, undefined],
    ["antigravity", ["3p-5h"], "antigravity-default", false, undefined, undefined],
    ["antigravity", ["gemini-5h"], "antigravity-default", true, undefined, undefined],
    ["opencode", ["go_weekly"], "opencode/big-pickle", false, undefined, undefined],
    ["opencode", ["go_weekly"], "opencode-go/big-pickle", true, undefined, undefined],
    ["opencode", ["budget_model"], "opencode/other", false, ["opencode/limited"], undefined],
    ["opencode", ["budget_model"], "opencode/limited", true, ["opencode/limited"], undefined],
    [
      "opencode",
      ["budget_all"],
      "anthropic/claude",
      false,
      undefined,
      ["opencode", "console-custom"],
    ],
    ["opencode", ["budget_all"], "opencode/model", true, undefined, ["opencode", "console-custom"]],
  ] as const)(
    "matches %s pools %s to %s",
    (driver, ids, model, usesFallback, modelIds, providerIds) => {
      const defaultSelection = { ...selection, model };
      expect(
        resolveNewThreadModelSelection({
          ...defaults,
          defaultSelection,
          providers: [
            provider({
              driver: ProviderDriverKind.make(driver),
              // Antigravity's saved default is an alias of the model the instance advertises.
              models: [
                {
                  slug: "gemini-4-carbon",
                  name: "Gemini 4 Carbon",
                  isCustom: false,
                  aliases: ["antigravity-default"],
                  capabilities: null,
                },
              ],
              usageLimits: {
                checkedAt: limited.checkedAt,
                windows: ids.map((id) => ({
                  ...window,
                  id,
                  usedPercent: 100,
                  ...(modelIds === undefined ? {} : { modelIds }),
                  ...(providerIds === undefined ? {} : { providerIds }),
                })),
              },
            }),
            available,
          ],
        }).selection,
      ).toEqual(usesFallback ? fallback : defaultSelection);
    },
  );
});

describe("pace", () => {
  it("shows consumed quota and elapsed pace when used display is selected", () => {
    expect(usageLimitDisplayPercent(80, false)).toBe(80);
    expect(usageLimitDisplayPercent(80, true)).toBe(20);
    expect(usageLimitDisplayPercent(40, true)).toBe(60);
    expect(usageLimitDisplayPercent(100, true)).toBe(0);
    expect(usageLimitDisplayPercent(0, true)).toBe(100);
  });
  it("places the clock three fifths through a five-hour window with two hours left", () => {
    expect(elapsedShare(window, now)).toBeCloseTo(0.6);
    expect(paceRemainingPercent(window, now)).toBe(40);
    expect(paceOf(window, now)).toBe("under");
    expect(paceOf({ ...window, usedPercent: 62 }, now)).toBe("on");
    expect(paceOf({ ...window, usedPercent: 80 }, now)).toBe("ahead");
  });
});

describe("pools", () => {
  const checkedAt = "2026-09-03T11:00:00.000Z";
  const weekly = {
    id: "seven_day",
    kind: "weekly",
    label: "Weekly",
    windowDurationMins: 7 * 24 * 60,
    resetsAt: "2026-09-06T12:00:00.000Z",
  } as const;
  const claude = ProviderDriverKind.make("claudeAgent");
  const source = {
    id: UsageLimitSourceId.make("hub"),
    kind: "cliproxy" as const,
    label: "hub",
    checkedAt,
  };
  const laptop = { entry: { target: { label: "Laptop" } } };

  it("merges one account reported natively on two environments and by a hub into one entry", () => {
    const native = provider({
      driver: claude,
      instanceId: ProviderInstanceId.make("claude"),
      auth: { status: "authenticated", email: "Same@example.com" },
      usageLimits: { checkedAt, windows: [{ ...window, usedPercent: 40 }] },
    });
    const input = new Map([
      [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [native] } }],
      [
        EnvironmentId.make("env-b"),
        {
          entry: { target: { label: "Desktop" } },
          serverConfig: {
            providers: [
              {
                ...native,
                usageLimits: {
                  checkedAt: "2026-09-03T11:30:00.000Z",
                  windows: [{ ...window, usedPercent: 55 }],
                },
              },
            ],
            usageLimitSources: [
              {
                ...source,
                accounts: [
                  {
                    id: "claude-same@example.com.json",
                    driver: claude,
                    email: "same@example.com",
                    plan: "Claude Subscription",
                    usageLimits: { checkedAt, windows: [{ ...window, usedPercent: 10 }] },
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);
    const accounts = collectLimitAccounts(input);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      key: "env-a:claude",
      sourceLabel: null,
      redeem: { environmentId: "env-b", input: { instanceId: "claude" } },
      environments: [
        { environmentId: "env-a", label: "Laptop" },
        { environmentId: "env-b", label: "Desktop" },
      ],
    });
    expect(accounts[0]?.limits.windows[0]?.usedPercent).toBe(55);
  });

  it("merges OpenCode Go limits from machines with the same API key", () => {
    const go = provider({
      driver: ProviderDriverKind.make("opencode"),
      instanceId: ProviderInstanceId.make("opencode"),
      auth: { status: "authenticated" },
      usageLimits: {
        checkedAt,
        credentialFingerprint: "shared-go-key",
        windows: [{ ...window, id: "go_rolling", usedPercent: 3 }],
      },
    });
    const input = new Map([
      [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [go] } }],
      [
        EnvironmentId.make("env-b"),
        {
          entry: { target: { label: "Desktop" } },
          serverConfig: {
            providers: [
              {
                ...go,
                usageLimits: {
                  ...go.usageLimits!,
                  checkedAt: "2026-09-03T11:30:00.000Z",
                  windows: [{ ...window, id: "go_rolling", usedPercent: 4 }],
                },
              },
            ],
          },
        },
      ],
    ]);
    const accounts = collectLimitAccounts(input);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.environments).toEqual([
      { environmentId: "env-a", label: "Laptop" },
      { environmentId: "env-b", label: "Desktop" },
    ]);
    expect(collectLimitPools(accounts, now)[0]?.windows[0]?.members).toHaveLength(1);
    expect(accounts[0]?.limits.windows[0]?.usedPercent).toBe(4);

    const differentKey = {
      ...go,
      usageLimits: { ...go.usageLimits!, credentialFingerprint: "other-go-key" },
    };
    input.set(EnvironmentId.make("env-b"), {
      entry: { target: { label: "Desktop" } },
      serverConfig: { providers: [differentKey] },
    });
    expect(collectLimitAccounts(input)).toHaveLength(2);

    input.set(EnvironmentId.make("env-a"), {
      ...laptop,
      serverConfig: {
        providers: [{ ...go, auth: { status: "authenticated", email: "same@example.com" } }],
      },
    });
    input.set(EnvironmentId.make("env-b"), {
      entry: { target: { label: "Desktop" } },
      serverConfig: {
        providers: [
          { ...differentKey, auth: { status: "authenticated", email: "SAME@example.com" } },
        ],
      },
    });
    expect(collectLimitAccounts(input)).toHaveLength(1);
  });

  it("takes windows from a fresher hub read but credits and redeem from the native instance", () => {
    const native = provider({
      driver: claude,
      instanceId: ProviderInstanceId.make("claude"),
      auth: { status: "authenticated", email: "same@example.com" },
      usageLimits: {
        checkedAt,
        windows: [{ ...window, usedPercent: 40 }],
        resetCredits: { availableCount: 2 },
      },
    });
    const input = new Map([
      [
        EnvironmentId.make("env-a"),
        {
          ...laptop,
          serverConfig: {
            providers: [native],
            usageLimitSources: [
              {
                ...source,
                accounts: [
                  {
                    id: "claude-same@example.com.json",
                    driver: claude,
                    email: "same@example.com",
                    usageLimits: {
                      checkedAt: "2026-09-03T11:30:00.000Z",
                      windows: [{ ...window, usedPercent: 55 }],
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);
    const [account] = collectLimitAccounts(input);
    expect(account?.limits.windows[0]?.usedPercent).toBe(55);
    expect(account?.limits.resetCredits?.availableCount).toBe(2);
    expect(account?.redeem).toEqual({ environmentId: "env-a", input: { instanceId: "claude" } });
    expect(account?.environments).toEqual([{ environmentId: "env-a", label: "Laptop" }]);
  });

  it("redeems on the environment whose snapshot supplied the credits on show", () => {
    const stale = provider({
      auth: { status: "authenticated", email: "same@example.com" },
      usageLimits: {
        checkedAt,
        windows: [window],
        resetCredits: { availableCount: 0 },
      },
    });
    const fresh = {
      ...stale,
      usageLimits: {
        checkedAt: "2026-09-03T11:30:00.000Z",
        windows: [window],
        resetCredits: { availableCount: 2 },
      },
    };
    const input = new Map([
      [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [stale] } }],
      [
        EnvironmentId.make("env-b"),
        { entry: { target: { label: "Desktop" } }, serverConfig: { providers: [fresh] } },
      ],
    ]);
    const [account] = collectLimitAccounts(input);
    expect(account?.limits.resetCredits?.availableCount).toBe(2);
    expect(account?.redeem).toEqual({ environmentId: "env-b", input: { instanceId: "codex" } });
  });

  it("keeps one email in two workspaces apart while merging each workspace's duplicates", () => {
    const login = (instanceId: string, workspaceId: string, usedPercent: number) =>
      provider({
        instanceId: ProviderInstanceId.make(instanceId),
        auth: { status: "authenticated", email: "same@example.com", workspaceId },
        usageLimits: { checkedAt, windows: [{ ...weekly, usedPercent }] },
      });
    const hubAccount = (id: string, workspaceId?: string) => ({
      id,
      driver: ProviderDriverKind.make("codex"),
      email: "same@example.com",
      ...(workspaceId ? { workspaceId } : {}),
      usageLimits: { checkedAt, windows: [{ ...weekly, usedPercent: 50 }] },
    });
    const input = new Map([
      [
        EnvironmentId.make("env-a"),
        {
          ...laptop,
          serverConfig: {
            providers: [login("business", "ws-business", 8), login("personal", "ws-plus", 26)],
            usageLimitSources: [
              { ...source, accounts: [hubAccount("plus.json", "ws-plus"), hubAccount("x.json")] },
            ],
          },
        },
      ],
      [
        EnvironmentId.make("env-b"),
        {
          entry: { target: { label: "Desktop" } },
          serverConfig: { providers: [login("personal", "ws-plus", 26)] },
        },
      ],
    ]);
    const accounts = collectLimitAccounts(input);
    expect(accounts.map((account) => account.key)).toEqual([
      "env-a:business",
      "env-a:personal",
      "env-a:hub:x.json",
    ]);
    expect(accounts[0]?.limits.windows[0]?.usedPercent).toBe(8);
    const withoutEmail = (id: string, workspaceId: string) => {
      const { email: _email, ...account } = hubAccount(id, workspaceId);
      return account;
    };
    const sameFile = new Map([
      [
        EnvironmentId.make("env-a"),
        {
          ...laptop,
          serverConfig: {
            providers: [],
            usageLimitSources: [{ ...source, accounts: [withoutEmail("a.json", "ws-1")] }],
          },
        },
      ],
      [
        EnvironmentId.make("env-b"),
        {
          ...laptop,
          serverConfig: {
            providers: [],
            usageLimitSources: [{ ...source, accounts: [withoutEmail("a.json", "ws-2")] }],
          },
        },
      ],
    ]);
    expect(collectLimitAccounts(sameFile).map((account) => account.key)).toEqual([
      "env-a:hub:a.json:ws-1",
      "env-b:hub:a.json:ws-2",
    ]);
    expect(accounts[1]?.environments.map((environment) => environment.label)).toEqual([
      "Laptop",
      "Desktop",
    ]);
  });

  it("joins a report without a workspace to the only workspace signed in with its email", () => {
    const native = provider({
      driver: claude,
      auth: { status: "authenticated", email: "same@example.com", workspaceId: "org-a" },
      usageLimits: { checkedAt, windows: [window] },
    });
    const hubAccount = {
      id: "claude.json",
      driver: claude,
      email: "same@example.com",
      usageLimits: { checkedAt, windows: [window] },
    };
    const withOther = (other: ServerProvider) =>
      new Map([
        [
          EnvironmentId.make("env-a"),
          {
            ...laptop,
            serverConfig: {
              providers: [native, other],
              usageLimitSources: [{ ...source, accounts: [hubAccount] }],
            },
          },
        ],
      ]);
    const unrelated = provider({ instanceId: ProviderInstanceId.make("codex-2") });
    expect(collectLimitAccounts(withOther(unrelated)).map((account) => account.key)).toEqual([
      "env-a:codex",
    ]);
    const unreadable = provider({
      ...native,
      instanceId: ProviderInstanceId.make("team"),
      auth: { ...native.auth, workspaceId: "org-b" },
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "probeFailed" } },
    });
    expect(collectLimitAccounts(withOther(unreadable)).map((account) => account.key)).toEqual([
      "env-a:codex",
      "env-a:hub:claude.json",
    ]);
  });

  it.each([
    [
      "one remote hub under environment-local ids",
      "http://hub:8317",
      "laptop-hub",
      "http://hub:8317",
      1,
    ],
    ["two remote hubs under one id", "http://hub:8317", "hub", "http://hub-8317", 2],
    [
      "each machine's own localhost hub",
      "http://localhost:8317",
      "hub",
      "http://localhost:8317",
      2,
    ],
  ] as const)(
    "keeps email-less hub identity across environments: %s",
    (_, firstEndpoint, secondId, secondEndpoint, count) => {
      const seat = {
        id: "claude-team-seat.json",
        driver: claude,
        usageLimits: { checkedAt, windows: [window] },
      };
      const hubAt = (id: string, endpoint: string | undefined) => ({
        ...source,
        id: UsageLimitSourceId.make(id),
        ...(endpoint ? { origin: new URL(endpoint).origin, endpoint } : {}),
        accounts: [seat],
      });
      const input = new Map([
        [
          EnvironmentId.make("env-a"),
          {
            ...laptop,
            serverConfig: { providers: [], usageLimitSources: [hubAt("hub", firstEndpoint)] },
          },
        ],
        [
          EnvironmentId.make("env-b"),
          {
            entry: { target: { label: "Desktop" } },
            serverConfig: { providers: [], usageLimitSources: [hubAt(secondId, secondEndpoint)] },
          },
        ],
      ]);
      const accounts = collectLimitAccounts(input);
      expect(accounts).toHaveLength(count);
      expect(accounts[0]?.displayName).toBe("claude-team-seat");
    },
  );

  it.each([
    ["an anonymous remote quota source once", "http://100.64.0.1:8320/quota", ["Gateway"]],
    [
      "a loopback quota source per environment",
      "http://localhost:8320/quota",
      ["Laptop · Gateway", "Desktop · Gateway"],
    ],
  ] as const)("shows %s", (_, endpoint, labels) => {
    const quota = (at: string) => ({
      ...source,
      kind: "http" as const,
      label: "Gateway",
      endpoint,
      checkedAt: at,
      accounts: [],
      quotaAccounts: [{ id: "a", label: at, windows: [window] }],
    });
    const input = new Map([
      [
        EnvironmentId.make("env-a"),
        { ...laptop, serverConfig: { providers: [], usageLimitSources: [quota(checkedAt)] } },
      ],
      [
        EnvironmentId.make("env-b"),
        {
          entry: { target: { label: "Desktop" } },
          serverConfig: { providers: [], usageLimitSources: [quota("2026-09-03T11:30:00.000Z")] },
        },
      ],
    ]);
    const sources = collectHttpQuotaSources(input);
    expect(sources.map((quotaSource) => quotaSource.label)).toEqual(labels);
    expect(sources.at(-1)?.quotaAccounts?.[0]?.label).toBe("2026-09-03T11:30:00.000Z");
  });

  it("names a failed account of a hub shared by two environments once", () => {
    const hub = {
      ...source,
      endpoint: "http://100.64.0.1:8317",
      accounts: [
        {
          id: "acct",
          driver: claude,
          email: "failed@example.com",
          usageLimits: { checkedAt, windows: [], unavailable: { reason: "probeFailed" as const } },
        },
      ],
    };
    const failed = unshownFailedHubAccounts(
      new Map([
        [
          EnvironmentId.make("env-a"),
          { ...laptop, serverConfig: { providers: [], usageLimitSources: [hub] } },
        ],
        [
          EnvironmentId.make("env-b"),
          {
            entry: { target: { label: "Desktop" } },
            serverConfig: { providers: [], usageLimitSources: [structuredClone(hub)] },
          },
        ],
      ]),
    );
    expect([...failed.values()]).toEqual(["failed@example.com"]);
  });

  it("pools Codex windows by kind, whichever slot reported them", () => {
    const codexAccount = (id: string, slots: readonly string[]) => ({
      id,
      driver: ProviderDriverKind.make("codex"),
      usageLimits: {
        checkedAt,
        windows: slots.map((slot) => ({ ...weekly, id: slot, usedPercent: 50 })),
      },
    });
    const pooled = (accounts: ReturnType<typeof codexAccount>[]) =>
      collectLimitPools(
        collectLimitAccounts(
          new Map([
            [
              EnvironmentId.make("env-a"),
              {
                ...laptop,
                serverConfig: { providers: [], usageLimitSources: [{ ...source, accounts }] },
              },
            ],
          ]),
        ),
        now,
      )[0]?.windows ?? [];
    for (const order of [
      [codexAccount("business", ["primary"]), codexAccount("plus", ["secondary"])],
      [codexAccount("plus", ["secondary"]), codexAccount("business", ["primary"])],
    ]) {
      const windows = pooled(order);
      expect(windows.map((window) => window.id)).toEqual(["weekly"]);
      expect(windows[0]?.members).toHaveLength(2);
    }
    expect(
      pooled([codexAccount("a", ["secondary"]), codexAccount("b", ["primary", "secondary"])]).map(
        (window) => window.id,
      ),
    ).toEqual(["weekly", "weekly:secondary"]);
  });

  it("weights pooled Codex quota and resets by each account's plan capacity", () => {
    const [pool] = collectLimitPools(
      collectLimitAccounts(
        new Map([
          [
            EnvironmentId.make("env-a"),
            {
              ...laptop,
              serverConfig: {
                providers: [],
                usageLimitSources: [
                  {
                    ...source,
                    accounts: [
                      ["pro", "ChatGPT Pro 200 Subscription", 100],
                      ["plus", "ChatGPT Plus Subscription", 0],
                    ].map(([id, plan, usedPercent]) => ({
                      id: String(id),
                      email: `${id}@example.com`,
                      driver: ProviderDriverKind.make("codex"),
                      plan: String(plan),
                      usageLimits: {
                        checkedAt,
                        windows: [{ ...weekly, id: "secondary", usedPercent: Number(usedPercent) }],
                      },
                    })),
                  },
                ],
              },
            },
          ],
        ]),
      ),
      now,
    );
    const [pooledWeekly] = pool?.windows ?? [];
    // Pro 20x holds 20 of the pool's 21 capacity parts.
    expect(pooledWeekly?.remainingPercent).toBe(5);
    expect(
      pooledWeekly?.resets.map(({ member, restoresPercent }) => [
        member.account.email,
        restoresPercent,
      ]),
    ).toContainEqual(["pro@example.com", 95]);
  });

  it("pools windows by id across accounts and orders resets by when they land", () => {
    const input = new Map([
      [
        EnvironmentId.make("env-a"),
        {
          ...laptop,
          serverConfig: {
            providers: [],
            usageLimitSources: [
              {
                ...source,
                accounts: [
                  {
                    id: "a",
                    driver: claude,
                    usageLimits: {
                      checkedAt,
                      windows: [
                        { ...window, usedPercent: 80, resetsAt: "2026-09-03T13:00:00.000Z" },
                        { ...weekly, usedPercent: 20 },
                      ],
                    },
                  },
                  {
                    id: "b",
                    driver: claude,
                    usageLimits: {
                      checkedAt,
                      windows: [{ ...window, usedPercent: 40 }],
                    },
                  },
                  {
                    id: "c",
                    driver: ProviderDriverKind.make("codex"),
                    usageLimits: { checkedAt, windows: [{ ...weekly, usedPercent: 50 }] },
                  },
                  {
                    id: "unsupported",
                    driver: claude,
                    usageLimits: {
                      checkedAt,
                      windows: [],
                      unavailable: { reason: "unsupported" as const },
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);
    const pools = collectLimitPools(collectLimitAccounts(input), now);
    expect(pools.map((pool) => [pool.driver, pool.accounts.length])).toEqual([
      ["claudeAgent", 2],
      ["codex", 1],
    ]);
    const [session, week] = pools[0]!.windows;
    const untimed = collectLimitPools(
      collectLimitAccounts(input).map((account) =>
        account.key === "env-a:hub:b"
          ? {
              ...account,
              limits: {
                ...account.limits,
                windows: account.limits.windows.map((w) => ({ ...w, resetsAt: undefined })),
              },
            }
          : account,
      ),
      now,
    );
    expect(untimed[0]?.windows[0]?.pace).toBe("on");
    expect(session).toMatchObject({
      id: "five_hour",
      remainingPercent: 40,
      usedPercent: 60,
      pace: "under",
      paceRemainingPercent: 30,
    });
    expect(
      session?.resets.map((reset) => [reset.member.account.key, reset.restoresPercent]),
    ).toEqual([
      ["env-a:hub:a", 40],
      ["env-a:hub:b", 20],
    ]);
    expect(week).toMatchObject({ id: "seven_day", remainingPercent: 80, members: [{}] });
    // Codex reports `primary` for both its five-hour and (on Go) monthly window.
    const mixed = collectLimitPools(
      [
        ...collectLimitAccounts(input),
        {
          key: "go",
          driver: claude,
          displayName: "Go",
          email: undefined,
          plan: undefined,
          accentColor: undefined,
          environments: [],
          sourceLabel: null,
          redeem: null,
          limits: {
            checkedAt,
            windows: [
              {
                id: "five_hour",
                kind: "monthly",
                label: "Monthly",
                usedPercent: 82,
                windowDurationMins: 30 * 24 * 60,
                resetsAt: "2026-09-14T12:00:00.000Z",
              },
            ],
          },
        },
      ],
      now,
    );
    expect(mixed[0]?.windows.map((window) => [window.kind, window.members.length])).toEqual([
      ["session", 2],
      ["weekly", 1],
      ["monthly", 1],
    ]);
    expect(session?.members.map((member) => member.account.key)).toEqual([
      "env-a:hub:a",
      "env-a:hub:b",
    ]);
    expect(pools[0]?.accounts.map((account) => account.key)).toEqual([
      "env-a:hub:a",
      "env-a:hub:b",
    ]);

    // Changing reset order must preserve the rounded percentages for the same readings.
    for (const { readings, used, left } of [
      { readings: [94, 94.3, 97.9, 99.8], used: 97, left: 4 },
      { readings: [70, 87, 85.50000000000001, 1e-30, 1e-30], used: 49, left: 51 },
    ]) {
      const resetTimes = readings.map((_, index) => `2026-09-03T1${3 + index}:00:00.000Z`);
      for (const order of [resetTimes, [...resetTimes].reverse()]) {
        const [pooled] = collectLimitPools(
          readings.map((usedPercent, index) => ({
            key: `pooled-${index}`,
            driver: claude,
            displayName: `Pooled ${index}`,
            email: undefined,
            plan: undefined,
            accentColor: undefined,
            environments: [],
            sourceLabel: null,
            redeem: null,
            limits: { checkedAt, windows: [{ ...window, usedPercent, resetsAt: order[index] }] },
          })),
          now,
        );
        expect(pooled?.windows[0]).toMatchObject({ usedPercent: used, remainingPercent: left });
      }
    }
  });
});

describe("pooled account columns", () => {
  const weekly = {
    ...window,
    id: "seven_day",
    kind: "weekly",
    label: "Weekly",
    windowDurationMins: 7 * 24 * 60,
  } as const;
  const account = (key: string, windows: LimitAccount["limits"]["windows"]): LimitAccount => ({
    key,
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: key,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: "Hub",
    redeem: null,
    limits: { checkedAt: "2026-09-03T11:00:00.000Z", windows },
  });

  // regression: #20349 sessions stay visible while the weekly quota is exhausted
  it.each([
    ["claudeAgent", "13:00", 40, "14:00", 100],
    ["claudeAgent", "15:00", 100, "15:00", 100],
    ["codex", "15:00", 40, "14:00", 60],
  ] as const)(
    "%s session resetting at %s with %i percent spent becomes usable at %s with %i percent restored",
    (driver, sessionReset, usedPercent, usableAt, restoresPercent) => {
      const at = (time: string) => `2026-09-03T${time}:00.000Z`;
      const a = {
        ...account("a", [
          {
            ...window,
            id: driver === "codex" ? "primary" : window.id,
            usedPercent,
            resetsAt: at(sessionReset),
          },
          {
            ...weekly,
            id: driver === "codex" ? "secondary" : weekly.id,
            usedPercent: 100,
            resetsAt: at("14:00"),
          },
        ]),
        driver: ProviderDriverKind.make(driver),
      };
      const [session] = collectLimitPools([a], now)[0]!.windows;
      expect.soft(session?.remainingPercent).toBe(0);
      expect(session?.resets[0]).toMatchObject({
        at: Date.parse(at(usableAt)),
        restoresPercent,
      });
    },
  );

  it("excludes weekly-blocked sessions from the pool without changing snapshots or model allowances", () => {
    const blocked = account("blocked", [
      window,
      { ...weekly, usedPercent: 100 },
      { ...weekly, id: "seven_day_fable", usedPercent: 20 },
    ]);
    const accounts = [
      blocked,
      account("available", [
        { ...window, usedPercent: 20 },
        { ...weekly, usedPercent: 99 },
        { ...weekly, id: "seven_day_fable", usedPercent: 40 },
      ]),
      { ...blocked, key: "cursor", driver: ProviderDriverKind.make("cursor") },
    ];
    const snapshot = structuredClone(accounts);
    const [claude, cursor] = collectLimitPools(accounts, now);
    expect.soft(claude?.windows.map((row) => row.remainingPercent)).toEqual([40, 1, 70]);
    expect.soft(cursor?.windows.map((row) => row.remainingPercent)).toEqual([60, 0, 80]);
    expect(accounts).toEqual(snapshot);
  });

  it.each([false, true])("groups Antigravity model families (unnamed: %s)", (unnamed) => {
    const firstId = unnamed ? "alpha" : "gemini";
    const firstLabel = unnamed ? "Antigravity" : "Gemini Models";
    const secondId = unnamed ? "beta" : "3p";
    const secondLabel = unnamed ? "Antigravity" : "Claude and GPT models";
    const antigravity = ProviderDriverKind.make("antigravity");
    const interleaved = [
      {
        id: `${firstId}-weekly`,
        kind: "weekly" as const,
        label: `${firstLabel} · Weekly`,
        usedPercent: 55,
        windowDurationMins: 10_080,
      },
      {
        id: `${secondId}-5h`,
        kind: "session" as const,
        label: `${secondLabel} · 5-hour`,
        usedPercent: 10,
        windowDurationMins: 300,
      },
      {
        id: `${firstId}-5h`,
        kind: "session" as const,
        label: `${firstLabel} · 5-hour`,
        usedPercent: 80,
        windowDurationMins: 300,
      },
      {
        id: `${secondId}-weekly`,
        kind: "weekly" as const,
        label: `${secondLabel} · Weekly`,
        usedPercent: 25,
        windowDurationMins: 10_080,
      },
    ];
    const [pool] = collectLimitPools(
      [
        {
          key: "antigravity:a@example.com",
          driver: antigravity,
          displayName: "Antigravity",
          email: "a@example.com",
          plan: undefined,
          accentColor: undefined,
          environments: [{ environmentId: EnvironmentId.make("env-a"), label: "Laptop" }],
          sourceLabel: null,
          redeem: null,
          limits: { checkedAt: "2026-09-03T11:00:00.000Z", windows: interleaved },
        },
      ],
      now,
    );
    expect(pool?.windows.map((row) => row.id)).toEqual([
      `${firstId}-5h`,
      `${firstId}-weekly`,
      `${secondId}-5h`,
      `${secondId}-weekly`,
    ]);

    const agyInstance = provider({
      driver: antigravity,
      instanceId: ProviderInstanceId.make("antigravity"),
      usageLimits: { checkedAt: "2026-09-03T11:00:00.000Z", windows: interleaved },
    });
    const report = collectProviderUsageLimits(agyInstance.instanceId, [agyInstance], [], now);
    expect(report?.accounts[0]?.limits.windows.map((row) => row.id)).toEqual([
      `${firstId}-5h`,
      `${firstId}-weekly`,
      `${secondId}-5h`,
      `${secondId}-weekly`,
    ]);
  });
});

describe("provider row summary", () => {
  const hour = 60 * 60_000;
  const at = (hours: number) => DateTime.formatIso(DateTime.makeUnsafe(now + hours * hour));
  type Windows = LimitAccount["limits"]["windows"];
  const account = (key: string, driver: string, windows: Windows, plan?: string): LimitAccount => ({
    key,
    driver: ProviderDriverKind.make(driver),
    displayName: key,
    email: undefined,
    plan,
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
    limits: { checkedAt: "2026-09-03T11:00:00.000Z", windows },
  });
  const session = (usedPercent: number, resetsInHours: number) => ({
    id: "five_hour",
    kind: "session" as const,
    label: "Session",
    usedPercent,
    windowDurationMins: 300,
    resetsAt: at(resetsInHours),
  });
  const weekly = (usedPercent: number, resetsInHours: number, id = "seven_day") => ({
    id,
    kind: "weekly" as const,
    label: id === "seven_day" ? "Weekly" : "Weekly · Fable",
    usedPercent,
    windowDurationMins: 7 * 24 * 60,
    resetsAt: at(resetsInHours),
  });
  const summarize = (accounts: readonly LimitAccount[]) =>
    summarizeLimitPool(collectLimitPools(accounts, now)[0]!, now);
  const shown = (accounts: readonly LimitAccount[]) => {
    const { headline, alerts } = summarize(accounts);
    return {
      headline: headline && [headline.window.id, headline.window.remainingPercent, headline.lead],
      alerts: alerts.map((line) => [line.window.id, line.lead?.kind]),
    };
  };

  it("words the row, its troubled limits and its accounts apart", () => {
    const pool = collectLimitPools(
      [
        account("a", "claudeAgent", [session(100, 2), weekly(100, 80, "seven_day_fable")], "Max"),
        account("b", "claudeAgent", [session(10, 3), weekly(100, 80, "seven_day_fable")], "Max"),
      ],
      now,
    )[0]!;
    const needsAccess = {
      key: "c",
      driver: pool.driver,
      displayName: "c",
      email: undefined,
      where: "Laptop",
      state: "needsAccess" as const,
      message: undefined,
      external: undefined,
      access: null,
    };
    expect(describeLimitRow(pool, [needsAccess], now, () => null)).toMatchObject({
      detail: "3 accounts",
      caption: "Session: +50% in 2h",
      limitNotes: [
        "Weekly · Fable: Every account is at its limit",
        "1 of 2 accounts has reached a limit",
      ],
      accountNotes: ["1 account needs usage access"],
    });
  });

  it("warns for an account that is out or will run out before its reset, once it has history", () => {
    const warns = (usedPercent: number, hoursToReset: number) =>
      accountWindowWarns(session(usedPercent, hoursToReset), now);
    expect(warns(100, 2)).toBe(true);
    expect(warns(80, 2)).toBe(true);
    expect(warns(40, 2)).toBe(false);
    // 2% of the window has passed.
    expect(warns(20, 4.9)).toBe(false);
  });

  it("numbers accounts only when their names would not tell them apart", () => {
    const names = (...displayNames: readonly (string | null)[]) => [
      ...limitAccountNames(
        displayNames.map((displayName, index) => ({ key: `${index}`, displayName })),
        "Claude",
      ).values(),
    ];
    expect(names("Home", "Work")).toEqual(["Home", "Work"]);
    expect(names(null, "Work", null)).toEqual(["Claude 1", "Work", "Claude 2"]);
    expect(names("MT", "MT")).toEqual(["MT 1", "MT 2"]);
    expect(names("Claude 2", null, null)).toEqual(["Claude 2", "Claude 1", "Claude 3"]);
  });

  it("drops the provider from a plan name only when a plan remains", () => {
    expect(limitPlanName("Claude Max Subscription")).toBe("Max");
    expect(limitPlanName("ChatGPT Pro 200 Subscription")).toBe("Pro 200");
    expect(limitPlanName("ChatGPT Subscription")).toBe("ChatGPT Subscription");
    expect(limitPlanName("Claude API Key")).toBe("Claude API Key");
  });

  it("is not on track while one of the pooled accounts is out", () => {
    const line = (used: readonly number[]) =>
      summarize(
        used.map((percent, index) => account(`${index}`, "claudeAgent", [session(percent, 1)])),
      ).headline!;
    expect(limitLineOnTrack(line([60, 10]))).toBe(true);
    expect(line([100, 10]).window.onTrack).toBe(true);
    expect(limitLineOnTrack(line([100, 10]))).toBe(false);
  });

  it("leads with the tightest limit that blocks every model and flags a spent model limit", () => {
    expect(
      shown([
        account("a", "claudeAgent", [
          session(20, 3),
          weekly(48, 80),
          weekly(100, 80, "seven_day_fable"),
        ]),
      ]),
    ).toEqual({
      headline: ["seven_day", 52, null],
      alerts: [["seven_day_fable", "reached"]],
    });
  });

  it("leads with the roomiest limit when every limit is scoped to some models", () => {
    const cursor = (id: string, usedPercent: number) => ({
      id,
      kind: "monthly" as const,
      label: id,
      usedPercent,
      resetsAt: at(200),
    });
    expect(
      shown([
        account("a", "cursor", [
          cursor("totalPercentUsed", 61),
          cursor("autoPercentUsed", 22),
          cursor("apiPercentUsed", 100),
        ]),
      ]),
    ).toEqual({
      headline: ["autoPercentUsed", 78, null],
      alerts: [["apiPercentUsed", "reached"]],
    });
  });

  it("keeps a limit only some accounts have out of the headline", () => {
    const credits = {
      id: "individual",
      kind: "monthly" as const,
      label: "Monthly credit limit",
      usedPercent: 100,
      resetsAt: at(300),
    };
    const codex = (key: string, extra: Windows = []) =>
      account(
        key,
        "codex",
        [{ ...session(30, 2), id: "primary" }, { ...weekly(20, 120), id: "secondary" }, ...extra],
        "ChatGPT Plus Subscription",
      );
    expect(shown([codex("a"), codex("b", [credits])])).toEqual({
      headline: ["session", 70, null],
      alerts: [["monthly", "reached"]],
    });
    // A seat's own credit cap applies only past its plan windows.
    expect(shown([codex("a", [credits])]).headline).toEqual(["session", 70, null]);
    const lines = summarize([codex("a"), codex("b", [credits]), codex("c", [credits])]).lines;
    const partial = lines.at(-1);
    expect(partial).toMatchObject({ partial: true, lead: { kind: "reached" } });
    expect(partial?.window.members).toHaveLength(2);
  });

  it("projects a run-out only when spending outpaces the window and beats the refill", () => {
    // One hour into five hours with half spent: the other half lasts one more hour.
    expect(shown([account("a", "claudeAgent", [session(50, 4)])]).headline).toEqual([
      "five_hour",
      50,
      { kind: "runsOut", inMs: hour },
    ]);
    // Four points ahead of the clock is on pace.
    expect(summarize([account("a", "claudeAgent", [session(24, 4)])]).headline?.lead).toBeNull();
    // Three minutes into the session is too early to project from.
    expect(summarize([account("a", "claudeAgent", [session(6, 4.95)])]).headline?.lead).toBeNull();
    // A reset a full window or more away leaves no elapsed time to measure a rate.
    expect
      .soft(summarize([account("a", "claudeAgent", [session(40, 5)])]).headline?.lead)
      .toBeNull();
    expect(summarize([account("a", "claudeAgent", [session(40, 6)])]).headline?.lead).toBeNull();
    // Ahead of pace, but the window resets before the projected run-out.
    expect(summarize([account("a", "claudeAgent", [session(90, 0.25)])]).headline?.lead).toBeNull();
  });

  it("calls a limit on track only once its pace is known to leave quota at the reset", () => {
    const onTrack = (accounts: readonly LimitAccount[]) =>
      summarize(accounts).headline?.window.onTrack;
    expect(onTrack([account("a", "claudeAgent", [session(20, 4)])])).toBe(true);
    // Slightly ahead of the clock is neither a warning nor a promise.
    expect(onTrack([account("a", "claudeAgent", [session(24, 4)])])).toBe(false);
    expect(onTrack([account("a", "claudeAgent", [session(1, 4.95)])])).toBe(false);
    expect(onTrack([account("a", "claudeAgent", [session(0, 2)])])).toBe(false);
    // A reset that already passed says nothing about the window that followed it.
    expect(onTrack([account("a", "claudeAgent", [session(95, -0.1)])])).toBe(false);
    const { resetsAt: _, ...untimed } = session(20, 4);
    expect(onTrack([account("a", "claudeAgent", [untimed])])).toBe(false);
    expect(
      onTrack([
        account("a", "claudeAgent", [session(10, 4)], "Max"),
        account("b", "claudeAgent", [untimed], "Max"),
      ]),
    ).toBe(false);
  });

  it("counts accounts that are out while the pool still has room", () => {
    const out = account("a", "claudeAgent", [session(100, 2)], "Max");
    const fresh = account("b", "claudeAgent", [session(10, 2)], "Max");
    expect(summarize([out, fresh])).toMatchObject({ spentAccounts: 1, headline: { lead: null } });
    expect(summarize([out, { ...out, key: "c" }])).toMatchObject({
      spentAccounts: 0,
      headline: { lead: { kind: "reached" } },
    });
    // Each is out of a different limit, so no limit is out on both.
    const other = (usedPercent: number) => ({
      ...session(usedPercent, 2),
      id: "other",
      label: "Other",
    });
    expect(
      summarize([
        account("a", "opencode", [session(100, 2), other(10)]),
        account("b", "opencode", [session(10, 2), other(100)]),
      ]).spentAccounts,
    ).toBe(2);
    // Rounds to 0% left, but the account can still work.
    expect(
      summarize([account("a", "claudeAgent", [session(99.6, 0.1)])]).headline?.lead,
    ).toBeNull();
  });

  it("flags a roomier limit that will run out before the headline does", () => {
    expect(shown([account("a", "claudeAgent", [session(60, 1), weekly(50, 140)])])).toEqual({
      headline: ["five_hour", 40, null],
      alerts: [["seven_day", "runsOut"]],
    });
  });

  it("times a shared pool by its next refill and a lone account by its reset", () => {
    const pooled = summarize([
      account("a", "claudeAgent", [session(100, 1)], "Max"),
      account("b", "claudeAgent", [session(100, 2)], "Max"),
    ]).headline;
    expect(pooled).toMatchObject({
      lead: { kind: "reached" },
      timing: { kind: "refill", at: now + hour, restoresPercent: 50 },
    });
    expect(summarize([account("a", "claudeAgent", [session(100, 1)])]).headline).toMatchObject({
      lead: { kind: "reached" },
      timing: { kind: "reset", countdown: { kind: "in", ms: hour } },
    });
  });

  it("labels each line and explains Cursor's own windows", () => {
    const cursorWindow = (id: string) => ({ ...weekly(10, 100, id), kind: "monthly" as const });
    const { lines } = summarize([
      account("a", "cursor", [cursorWindow("autoPercentUsed"), cursorWindow("apiPercentUsed")]),
    ]);
    expect(lines.map((line) => [line.label, typeof line.description])).toEqual([
      ["Cursor Models", "string"],
      ["Other Models", "string"],
    ]);
    const [plain] = summarize([account("a", "claudeAgent", [session(10, 4)])]).lines;
    expect(plain).toMatchObject({ label: "Session", description: undefined });
  });

  it("knows which windows cap one model rather than the whole plan", () => {
    const scoped = (driver: string, id: string, others: readonly string[] = []) =>
      isModelScopedWindow(
        ProviderDriverKind.make(driver),
        id,
        [id, ...others].map((windowId) => ({ id: windowId })),
      );
    expect(scoped("claudeAgent", "seven_day_opus")).toBe(true);
    expect(scoped("claudeAgent", "seven_day")).toBe(false);
    // Codex credits are the whole plan unless the seat also has plan windows.
    expect(scoped("codex", "individual")).toBe(false);
    expect(scoped("codex", "individual", ["primary"])).toBe(true);
    expect(scoped("codex", "individual", ["secondary"])).toBe(true);
  });

  it("opens a row only when there is more to show than its one bar", () => {
    const details = (accounts: readonly LimitAccount[], issues: readonly LimitIssueAccount[]) => {
      const pool = collectLimitPools(accounts, now)[0]!;
      return limitRowDetails(pool, summarizeLimitPool(pool, now), issues);
    };
    const lone = account("a", "claudeAgent", [session(10, 4)]);
    expect(details([lone], [])).toMatchObject({ multi: false, expandable: false });
    expect(details([{ ...lone, email: "a@example.com" }], [])).toMatchObject({ expandable: true });
    expect(
      details([account("a", "claudeAgent", [session(10, 4), weekly(10, 100)])], []),
    ).toMatchObject({ expandable: true });
    const issue = (key: string, state: LimitIssueAccount["state"]): LimitIssueAccount => ({
      key,
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: key,
      email: undefined,
      where: "",
      state,
      message: undefined,
      external: undefined,
      access: null,
    });
    expect(
      details([lone], [issue("x", "needsAccess"), issue("y", "failed"), issue("z", "failed")]),
    ).toMatchObject({ multi: true, needAccess: 1, failed: 2, expandable: true });
    const usage = { label: "Usage", url: "https://example.com/usage" };
    const extras = (key: string): LimitAccount => ({
      ...account(key, "claudeAgent", [session(10, 4)], "Max"),
      limits: {
        checkedAt: "2026-09-03T11:00:00.000Z",
        windows: [session(10, 4)],
        zeroSpendCap: true,
        externalUsage: usage,
        resetCredits: { availableCount: 2 },
      },
    });
    expect(details([extras("a"), extras("b")], [])).toMatchObject({
      banked: 4,
      zeroCapAccounts: 2,
      externalLinks: [usage],
    });
    // Credits nobody here can redeem are counted, but are no reason to open the row.
    const banked = { ...lone, limits: { ...lone.limits, resetCredits: { availableCount: 2 } } };
    expect(details([banked], [])).toMatchObject({ banked: 2, expandable: false });
  });
});

describe("limit issues", () => {
  const checkedAt = "2026-09-03T11:00:00.000Z";
  const limits = (overrides: Partial<NonNullable<ServerProvider["usageLimits"]>>) => ({
    checkedAt,
    windows: [],
    ...overrides,
  });
  const environment = EnvironmentId.make("env-a");
  const source = (overrides: object) => ({
    id: UsageLimitSourceId.make("hub"),
    kind: "cliproxy" as const,
    label: "hub",
    checkedAt,
    accounts: [],
    ...overrides,
  });

  it("names each account without bars by its state and leaves accounts with nothing to say out", () => {
    const named = (id: string, usageLimits: NonNullable<ServerProvider["usageLimits"]>) =>
      provider({ instanceId: ProviderInstanceId.make(id), usageLimits });
    const issues = collectLimitIssues(
      new Map([
        [
          environment,
          {
            entry: { target: { label: "Laptop" } },
            serverConfig: {
              providers: [
                named("ok", limits({ windows: [window] })),
                named("ask", limits({ needsUsageAccess: true })),
                named("down", limits({ unavailable: { reason: "probeFailed" } })),
                named("api-key", limits({ unavailable: { reason: "unsupported" } })),
                named(
                  "team",
                  limits({
                    unavailable: { reason: "unsupported" },
                    externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com" },
                  }),
                ),
                named("bare", limits({})),
              ],
            },
          },
        ],
      ]),
    );
    expect(issues.map((issue) => [issue.key, issue.state])).toEqual([
      ["env-a:ask", "needsAccess"],
      ["env-a:down", "failed"],
      ["env-a:team", "external"],
      ["env-a:bare", "empty"],
    ]);
    expect(issues[0]?.access).toEqual({ environmentId: environment, instanceId: "ask" });
  });

  it("gives a hub a row only when it errors or has no readable accounts", () => {
    const hubAccount = {
      id: "a.json",
      driver: ProviderDriverKind.make("codex"),
      usageLimits: limits({ windows: [window] }),
    };
    const notices = collectLimitSourceNotices(
      new Map([
        [
          environment,
          {
            entry: { target: { label: "Laptop" } },
            serverConfig: {
              providers: [],
              usageLimitSources: [
                source({ accounts: [hubAccount] }),
                source({ id: UsageLimitSourceId.make("down"), error: "Connection refused." }),
                source({ id: UsageLimitSourceId.make("other"), unreadProviders: ["Gemini"] }),
                source({ id: UsageLimitSourceId.make("none") }),
              ],
            },
          },
        ],
      ]),
    );
    expect(notices.map((notice) => [notice.key, notice.state])).toEqual([
      ["env-a:down", "error"],
      ["env-a:other", "skipped"],
      ["env-a:none", "empty"],
    ]);
  });

  it("pools an HTTP quota source's accounts into one row", () => {
    const quota = (id: string, usedPercent: number) => ({
      id,
      label: id,
      windows: [{ id: "daily", kind: "other" as const, label: "Daily", usedPercent }],
    });
    const [httpSource] = collectHttpQuotaSources(
      new Map([
        [
          environment,
          {
            entry: { target: { label: "Laptop" } },
            serverConfig: {
              providers: [],
              usageLimitSources: [
                source({ kind: "http", quotaAccounts: [quota("eu", 30), quota("us", 70)] }),
              ],
            },
          },
        ],
      ]),
    );
    const { headline } = summarizeLimitPool(httpQuotaPool(httpSource!, now), now);
    expect(headline?.window).toMatchObject({ id: "daily", remainingPercent: 50 });
    expect(headline?.window.members).toHaveLength(2);
  });
});

describe("/usage-limits", () => {
  const limits = { checkedAt: "2026-09-03T11:00:00.000Z", windows: [window] };
  const selected = provider({
    usageLimits: limits,
    auth: { status: "authenticated", email: "same@example.com" },
  });
  const sources = [
    {
      id: UsageLimitSourceId.make("hub"),
      kind: "cliproxy" as const,
      label: "Accounts",
      origin: "http://hub:8317",
      checkedAt: limits.checkedAt,
      accounts: [
        {
          id: "duplicate",
          driver: selected.driver,
          email: "SAME@example.com",
          usageLimits: limits,
        },
        { id: "oss", driver: selected.driver, plan: "Codex OSS", usageLimits: limits },
        { id: "other-provider", driver: ProviderDriverKind.make("claude"), usageLimits: limits },
      ],
    },
  ];

  it("uses hub credit balances and redemption targets in the composer, including native duplicates", () => {
    const hubs = sources.map((source) => ({
      ...source,
      accounts: source.accounts.map((account) => ({
        ...account,
        usageLimits: {
          ...account.usageLimits,
          resetCredits: { availableCount: 2, nextCreditId: `${account.id}-credit` },
        },
      })),
    }));
    const report = collectProviderUsageLimits(selected.instanceId, [selected], hubs, now);
    expect(report?.accounts[0]?.limits.resetCredits?.availableCount).toBe(2);
    expect(report?.accounts[0]?.resetCreditInput).toEqual({
      sourceId: "hub",
      accountId: "duplicate",
      creditId: "duplicate-credit",
    });
    expect(report?.accounts.find((account) => account.id === "hub:oss")?.resetCreditInput).toEqual({
      sourceId: "hub",
      accountId: "oss",
      creditId: "oss-credit",
    });
  });

  it("keeps unidentified custom instances separate, filtering by driver", () => {
    const report = collectProviderUsageLimits(
      selected.instanceId,
      [
        selected,
        provider({
          instanceId: ProviderInstanceId.make("codex-work"),
          displayName: "Work",
          usageLimits: { ...limits, resetCredits: { availableCount: 2 } },
        }),
        provider({
          driver: ProviderDriverKind.make("claude"),
          instanceId: ProviderInstanceId.make("claude"),
          usageLimits: limits,
        }),
      ],
      sources,
      now,
    );
    expect(report?.createdAt).toBe("2026-09-03T12:00:00.000Z");
    expect(report?.accounts.map((account) => account.id)).toEqual([
      "codex",
      "codex-work",
      "hub:oss",
    ]);
    expect(report?.accounts[0]).toMatchObject({
      instanceId: selected.instanceId,
      email: selected.auth.email,
    });
    expect(report?.accounts[1]).toMatchObject({
      displayName: "Work",
      limits: { resetCredits: { availableCount: 2 } },
    });
    expect(report?.accounts[2]).toMatchObject({
      label: "Accounts · oss",
      sourceLabel: "CLI Proxy",
      plan: "Codex OSS",
    });
    expect(report?.notices).toEqual([]);
  });

  it("supports a source-only provider and keeps duplicates when the native probe failed", () => {
    expect(
      collectProviderUsageLimits(selected.instanceId, [provider({})], sources, now)?.accounts.map(
        (account) => account.id,
      ),
    ).toEqual(["hub:duplicate", "hub:oss"]);
    const failed = provider({ usageLimits: { ...limits, unavailable: { reason: "probeFailed" } } });
    expect(
      collectProviderUsageLimits(selected.instanceId, [failed], sources, now)?.accounts.map(
        (account) => account.id,
      ),
    ).toEqual(["codex", "hub:duplicate", "hub:oss"]);
    expect(collectProviderUsageLimits(selected.instanceId, [provider({})], [], now)).toBeNull();
    expect(
      collectProviderUsageLimits(
        selected.instanceId,
        [provider({ enabled: false, usageLimits: limits })],
        [],
        now,
      ),
    ).toBeNull();
  });

  it("advertises global and workspace commands only for providers present in Limits", () => {
    const withWorkspace = provider({
      workspaceSnapshots: [
        { cwd: "/tmp/project", checkedAt: limits.checkedAt, slashCommands: [], skills: [] },
      ],
    });
    const [supported] = withUsageLimitsCommands([withWorkspace], sources);
    expect(supported?.slashCommands.map((command) => command.name)).toEqual(["usage-limits"]);
    expect(
      supported?.workspaceSnapshots?.[0]?.slashCommands.map((command) => command.name),
    ).toEqual(["usage-limits"]);
    expect(withUsageLimitsCommands([withWorkspace], [])[0]?.slashCommands).toEqual([]);
    const ownCommand = provider({
      slashCommands: [{ name: "usage-limits", description: "Provider's own" }],
    });
    expect(withUsageLimitsCommands([ownCommand], [])[0]?.slashCommands).toEqual([
      { name: "usage-limits", description: "Provider's own" },
    ]);
    const unreadable = { ...sources[0]!, accounts: [], error: "token expired" };
    expect(
      withUsageLimitsCommands([withWorkspace], [unreadable])[0]?.slashCommands.map(
        (command) => command.name,
      ),
    ).toEqual(["usage-limits"]);
    expect(
      withUsageLimitsCommands([selected], [])[0]?.slashCommands.map((command) => command.name),
    ).toEqual(["usage-limits"]);
    const unrelated = provider({ driver: ProviderDriverKind.make("claudeAgent") });
    const disabled = provider({ ...unrelated, enabled: false, usageLimits: limits });
    const mixed = withUsageLimitsCommands([selected, withWorkspace, unrelated, disabled], []);
    expect(mixed.map((entry) => entry.slashCommands.map((command) => command.name))).toEqual([
      ["usage-limits"],
      ["usage-limits"],
      [],
      [],
    ]);
    expect(mixed[2]).toBe(unrelated);
    expect(mixed[3]).toBe(disabled);
  });
});

describe("sameUsageLimitCommandCoverage", () => {
  const codexAccount = {
    id: "a",
    driver: ProviderDriverKind.make("codex"),
    usageLimits: { checkedAt: "2026-09-03T11:00:00.000Z", windows: [] },
  };
  const base = {
    id: UsageLimitSourceId.make("hub"),
    kind: "cliproxy" as const,
    label: "Accounts",
    checkedAt: "2026-09-03T11:00:00.000Z",
  };
  it("ignores quota movement but not the drivers offered the command", () => {
    const withCodex = [{ ...base, accounts: [codexAccount] }];
    const withCodexLater = [
      {
        ...base,
        accounts: [
          {
            ...codexAccount,
            usageLimits: { ...codexAccount.usageLimits, checkedAt: "2026-09-03T12:00:00.000Z" },
          },
        ],
      },
    ];
    expect(sameUsageLimitCommandCoverage(withCodex, withCodexLater)).toBe(true);
    expect(sameUsageLimitCommandCoverage(withCodex, [{ ...base, accounts: [] }])).toBe(false);
  });
});
