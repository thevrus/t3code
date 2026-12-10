import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  canManageProviders: true,
  lastPicked: null as string | null,
  presentations: new Map() as ReadonlyMap<string, unknown>,
}));

type PressProps = { children?: ReactNode; label?: string; onPress: () => void };
vi.mock("react-native", () => ({
  Pressable: ({
    children,
    onPress,
    accessibilityState,
  }: PressProps & { accessibilityState?: { expanded?: boolean } }) => (
    <button type="button" aria-expanded={accessibilityState?.expanded} onClick={onPress}>
      {children}
    </button>
  ),
  View: ({
    children,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
  }) => <div aria-label={accessibilityLabel}>{children}</div>,
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => false }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: PressProps) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../../native/v5-workspace-context", async () => ({
  NativeWorkspaceTabActivityContext: (await import("react")).createContext(null),
}));
vi.mock("../../state/preferences", () => ({ usageLimitsShowUsedAtom: {} }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.canManageProviders }));
vi.mock("../../state/use-composer-drafts", () => ({
  useStickyComposerModelSelection: () =>
    state.lastPicked === null ? null : { instanceId: state.lastPicked },
}));
vi.mock("../home/home-route-visibility", () => ({
  useAtomValueWhileVisible: () => state.presentations,
}));
vi.mock("./UsageLimitsSection", () => ({ ResetCredits: () => null }));
vi.mock("./useSaveUsageAccess", () => ({
  useSaveUsageAccess: () => ({ saving: false, error: null, save: vi.fn() }),
}));

import { UsageLimitsSection } from "./UsageLimitsPooled";

const now = Date.parse("2026-12-09T21:00:00.000Z");

function claude(name: string, limits: Partial<ServerProviderUsageLimits>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(name.toLowerCase().replace(" ", "_")),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: name,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${name}@example.com`, label: "Max" },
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
  resetsAt: "2026-12-09T23:00:00.000Z",
});

function show(providers: readonly ServerProvider[], onRetry = () => {}) {
  state.presentations = new Map([
    [
      EnvironmentId.make("laptop"),
      { entry: { target: { label: "Laptop" } }, serverConfig: { providers } },
    ],
  ]);
  const container = document.createElement("div");
  act(() =>
    createRoot(container).render(
      <UsageLimitsSection
        now={now}
        failedLabels={[]}
        selectedEnvironmentIds={null}
        onRetry={onRetry}
      />,
    ),
  );
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((element) =>
      element.textContent?.includes(label),
    );
  const bars = () =>
    [...container.querySelectorAll("div[aria-label]")].map((bar) => bar.getAttribute("aria-label"));
  return { text: () => container.textContent ?? "", button, bars };
}

describe("mobile usage limits", () => {
  beforeEach(() => {
    state.canManageProviders = true;
    state.lastPicked = null;
  });

  it("opens a provider to each account's own share and closes it again", () => {
    const screen = show([
      claude("Claude Work", { windows: [session(60)] }),
      claude("Claude Home", { windows: [session(10)] }),
    ]);
    const row = screen.button("2 accounts")!;
    expect(screen.text()).not.toContain("Claude Work");
    act(() => row.click());
    expect(screen.bars().toSorted()).toEqual([
      "Claude Home: 90% left, resets in 2h",
      "Claude Work: 40% left, resets in 2h",
    ]);
    act(() => row.click());
    expect(screen.text()).not.toContain("Claude Work");
  });

  it("starts with the last picked provider open", () => {
    state.lastPicked = "claude_work";
    const screen = show([claude("Claude Work", { windows: [session(60)] })]);
    expect(screen.button("Max")?.getAttribute("aria-expanded")).toBe("true");
    expect(screen.text()).toContain("Claude Work");
  });

  it("retries a failed account and offers Allow only where the user may grant access", () => {
    const onRetry = vi.fn();
    const providers = [
      claude("Claude Work", {
        unavailable: { reason: "probeFailed", message: "Request timed out." },
      }),
      claude("Claude Home", { needsUsageAccess: true }),
    ];
    const screen = show(providers, onRetry);
    act(() => screen.button("Retry")!.click());
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.button("Allow")).toBeDefined();

    state.canManageProviders = false;
    const readOnly = show(providers);
    expect(readOnly.text()).toContain("Needs usage access");
    expect(readOnly.button("Allow")).toBeUndefined();
  });
});
