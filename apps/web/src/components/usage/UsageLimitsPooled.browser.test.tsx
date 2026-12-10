import "../../index.css";

import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { useComposerDraftStore } from "../../composerDraftStore";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const grants = vi.hoisted(() => ({ canManageProviders: true }));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => grants.canManageProviders,
}));

const now = Date.parse("2026-12-09T21:00:00.000Z");
const hour = 60 * 60_000;

function claude(
  name: string,
  email: string,
  plan: string,
  limits: Partial<ServerProviderUsageLimits>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(name.toLowerCase().replace(" ", "_")),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: name,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email, label: plan },
    checkedAt: "2026-12-09T21:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt: "2026-12-09T21:00:00.000Z", windows: [], ...limits },
  };
}

const session = (usedPercent: number) => ({
  id: "five_hour",
  kind: "session" as const,
  label: "Session",
  usedPercent,
  windowDurationMins: 300,
  resetsAt: new Date(now + 2 * hour).toISOString(),
});

const limits = (providers: readonly ServerProvider[], onRetry = () => {}) => (
  <UsageLimitsPooled
    presentations={
      new Map([
        [
          EnvironmentId.make("laptop"),
          { entry: { target: { label: "Laptop" } }, serverConfig: { providers } },
        ],
      ])
    }
    now={now}
    onRetry={onRetry}
  />
);

it("names each subscription and its own share once the provider is opened", async () => {
  await using screen = await render(
    limits([
      claude("Claude Work", "work@example.com", "Max 20x", { windows: [session(60)] }),
      claude("Claude Home", "home@example.com", "Pro", { windows: [session(10)] }),
    ]),
  );
  await screen.getByRole("button", { name: /Claude 2 accounts/ }).click();
  const limit = screen.getByRole("group", { name: "Session" });
  await expect
    .element(limit.getByRole("img", { name: /^Claude Work: 40% left.*Resets/ }))
    .toBeVisible();
  await expect
    .element(limit.getByRole("img", { name: /^Claude Home: 90% left.*Resets/ }))
    .toBeVisible();
  const accounts = screen.getByRole("group", { name: "Accounts" });
  await expect.element(accounts.getByText("Max 20x")).toBeVisible();
  await expect.element(accounts.getByText("Pro")).toBeVisible();
});

it("tells unnamed accounts apart when only one of them has a limit", async () => {
  const unnamed = (id: string, windows: ServerProviderUsageLimits["windows"]) => ({
    ...claude(id, `${id}@example.com`, "Max", { windows }),
    displayName: undefined,
  });
  const weekly = { ...session(30), id: "seven_day", kind: "weekly" as const, label: "Weekly" };
  await using screen = await render(
    limits([unnamed("first", [session(60)]), unnamed("second", [session(10), weekly])]),
  );
  await screen.getByRole("button", { name: /Claude 2 accounts/ }).click();
  const bars = (label: string) =>
    screen
      .getByRole("group", { name: label })
      .getByRole("img")
      .elements()
      .map((bar) => bar.getAttribute("aria-label")?.split("%")[0]);
  await expect.element(screen.getByRole("group", { name: "Weekly" })).toBeVisible();
  expect(bars("Session").toSorted()).toEqual(["Claude 1: 40", "Claude 2: 90"]);
  expect(bars("Weekly")).toEqual(["Claude 2: 70"]);
  await expect
    .element(screen.getByRole("group", { name: "Accounts" }).getByText("Claude 2"))
    .toBeVisible();
});

it("puts an account that needs access above the limits, and only there", async () => {
  await using screen = await render(
    limits([
      claude("Claude Work", "work@example.com", "Claude Max Subscription", {
        windows: [session(60)],
      }),
      claude("Claude Home", "home@example.com", "Pro", { needsUsageAccess: true }),
    ]),
  );
  await screen.getByRole("button", { name: /Claude 2 accounts/ }).click();
  await expect.element(screen.getByRole("button", { name: "Allow" })).toBeVisible();
  expect(
    screen
      .getByRole("group")
      .elements()
      .map((group) => group.getAttribute("aria-label")),
  ).toEqual(["Claude Home", "Session", "Accounts"]);
  const accounts = screen.getByRole("group", { name: "Accounts" });
  await expect.element(accounts.getByText("Max", { exact: true })).toBeVisible();
  await expect.element(accounts.getByText("Claude Home")).not.toBeInTheDocument();
});

it("shows whose limits a lone account's row holds", async () => {
  await using screen = await render(
    limits([claude("Claude Work", "work@example.com", "Max 20x", { windows: [session(60)] })]),
  );
  await screen.getByRole("button", { name: /Claude Max 20x/ }).click();
  await expect.element(screen.getByText("Claude Work")).toBeVisible();
  await expect
    .element(screen.getByRole("group", { name: "Account" }).getByText("Max 20x"))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Toggle account email visibility" }))
    .toBeVisible();
});

it("tells unnamed accounts apart when none of them can be read", async () => {
  const unnamed = (id: string) => ({
    ...claude(id, `${id}@example.com`, "Max", { needsUsageAccess: true }),
    displayName: undefined,
  });
  await using screen = await render(limits([unnamed("first"), unnamed("second")]));
  await expect.element(screen.getByText("Claude 1")).toBeVisible();
  await expect.element(screen.getByText("Claude 2")).toBeVisible();
});

it("keeps the row's status in its name for screen readers once opened", async () => {
  await using screen = await render(
    limits([claude("Claude Work", "work@example.com", "Max 20x", { windows: [session(60)] })]),
  );
  await screen.getByRole("button", { name: /Claude Max 20x/ }).click();
  await expect
    .element(screen.getByRole("button", { name: /Claude Max 20x.*Resets in 2h/, expanded: true }))
    .toBeVisible();
});

it("says when one account is out even though the provider has room", async () => {
  await using screen = await render(
    limits([
      claude("Claude Work", "work@example.com", "Max", { windows: [session(100)] }),
      claude("Claude Home", "home@example.com", "Max", { windows: [session(10)] }),
    ]),
  );
  await expect.element(screen.getByText("1 of 2 accounts has reached a limit")).toBeVisible();
  await expect.element(screen.getByText(/On track/)).not.toBeInTheDocument();
});

it("starts with the provider last picked for a thread open", async () => {
  useComposerDraftStore.setState({ stickyActiveProvider: ProviderInstanceId.make("claude_work") });
  await using screen = await render(
    limits([claude("Claude Work", "work@example.com", "Max", { windows: [session(60)] })]),
  );
  await expect.element(screen.getByText("Claude Work")).toBeVisible();
  useComposerDraftStore.setState({ stickyActiveProvider: null });
});

it("retries a failed account and asks for access only where the user may grant it", async () => {
  const onRetry = vi.fn();
  const providers = [
    claude("Claude Work", "work@example.com", "Max", {
      unavailable: { reason: "probeFailed", message: "Request timed out." },
    }),
    claude("Claude Home", "home@example.com", "Pro", { needsUsageAccess: true }),
  ];
  {
    await using screen = await render(limits(providers, onRetry));
    await screen.getByRole("button", { name: "Retry" }).click();
    expect(onRetry).toHaveBeenCalledOnce();
    await screen.getByRole("button", { name: "Allow" }).click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
  }
  grants.canManageProviders = false;
  await using screen = await render(limits(providers));
  await expect.element(screen.getByText("Needs usage access")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Allow" })).not.toBeInTheDocument();
  grants.canManageProviders = true;
});
