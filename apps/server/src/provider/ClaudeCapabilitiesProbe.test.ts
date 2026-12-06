import * as NodeServices from "@effect/platform-node/NodeServices";
import { ClaudeSettings, type ServerProvider } from "@t3tools/contracts";
import { vi } from "vite-plus/test";
import * as ClaudeSdk from "@anthropic-ai/claude-agent-sdk";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import {
  buildClaudeCapabilitiesProbeQueryOptions,
  probeClaudeWorkspaceSnapshot,
} from "./ClaudeProvider.ts";

vi.mock("@anthropic-ai/claude-agent-sdk", { spy: true });

const hostPath = process.env.PATH;

const decodeClaudeSettings = Schema.decodeEffect(ClaudeSettings);

it("drops strict MCP mode, and only that, next to an administrator's managed-mcp.json", () => {
  const options = buildClaudeCapabilitiesProbeQueryOptions({
    executablePath: "/usr/bin/claude",
    abortController: new AbortController(),
    environment: { HOME: "/home/user" },
    cwd: undefined,
    managedMcpConfig: true,
    spawnVia: undefined,
  });

  // Claude exits before initializing when handed --strict-mcp-config here.
  assert.equal(options.strictMcpConfig, undefined);
  assert.deepEqual(options.mcpServers, {});
  assert.equal(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS, "false");
});

it.effect("keeps the machine's slash commands while a workspace probe fails", () =>
  Effect.gen(function* () {
    const query = vi.spyOn(ClaudeSdk, "query").mockImplementation(
      () =>
        ({
          initializationResult: () => Promise.reject(new Error("probe timed out")),
        }) as unknown as ReturnType<typeof ClaudeSdk.query>,
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => query.mockRestore()));
    const fileSystem = yield* FileSystem.FileSystem;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const snapshot = yield* probeClaudeWorkspaceSnapshot(
      yield* decodeClaudeSettings({ binaryPath: "claude" }),
      {
        skills: [],
        slashCommands: [{ name: "compact" }, { name: "code-review" }],
      } as unknown as ServerProvider,
      workspace,
      { PATH: hostPath, HOME: workspace },
    );
    assert.deepEqual(
      snapshot.slashCommands.map((command) => command.name),
      ["compact", "code-review"],
    );
    assert.strictEqual(snapshot.slashCommandsPending, true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("marks commands Claude Code does not ship as custom, once it marks its own", () =>
  Effect.gen(function* () {
    const command = (name: string, builtin?: boolean, description = "") => ({
      name,
      description,
      argumentHint: "",
      ...(builtin === undefined ? {} : { builtin }),
    });
    const marks = (commands: ReadonlyArray<ServerProvider["slashCommands"][number]>) =>
      commands.map(({ name, custom }) => [name, custom === true]);
    const probeCommands = (commands: ReadonlyArray<ReturnType<typeof command>>) =>
      Effect.gen(function* () {
        const query = vi.spyOn(ClaudeSdk, "query").mockImplementation(
          () =>
            ({
              initializationResult: () => Promise.resolve({ commands }),
            }) as unknown as ReturnType<typeof ClaudeSdk.query>,
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => query.mockRestore()));
        const fileSystem = yield* FileSystem.FileSystem;
        const workspace = yield* fileSystem.makeTempDirectoryScoped();
        const snapshot = yield* probeClaudeWorkspaceSnapshot(
          yield* decodeClaudeSettings({ binaryPath: "claude" }),
          { skills: [], slashCommands: [] } as unknown as ServerProvider,
          workspace,
          { PATH: hostPath, HOME: workspace },
        );
        return snapshot.slashCommands;
      }).pipe(Effect.scoped);

    assert.deepEqual(
      marks(
        yield* probeCommands([
          command("usage", true),
          command("deploy"),
          command("review", true),
          command("review"),
        ]),
      ),
      [
        ["compact", false],
        ["usage", false],
        ["deploy", true],
        ["review", false],
      ],
    );
    // A user's command listed before the built-in it shadows still loses to the built-in.
    const shadowed = (yield* probeCommands([
      command("review", undefined, "Mine"),
      command("review", true, "Claude's"),
    ])).find((command) => command.name === "review");
    assert.deepEqual([shadowed?.custom, shadowed?.description], [undefined, "Claude's"]);
    // An older Claude Code marks nothing, which says nothing about where a command comes from.
    assert.deepEqual(marks(yield* probeCommands([command("usage"), command("deploy")])), [
      ["compact", false],
      ["usage", false],
      ["deploy", false],
    ]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("lists a synced skill once, as the skill, not again as a custom command", () =>
  Effect.gen(function* () {
    const query = vi.spyOn(ClaudeSdk, "query").mockImplementation(
      () =>
        ({
          initializationResult: () =>
            Promise.resolve({
              commands: [
                { name: "usage", description: "", argumentHint: "", builtin: true },
                { name: "pdf", description: "", argumentHint: "" },
                { name: "deploy", description: "", argumentHint: "" },
              ],
            }),
        }) as unknown as ReturnType<typeof ClaudeSdk.query>,
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => query.mockRestore()));
    const fileSystem = yield* FileSystem.FileSystem;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const org = "11111111-1111-4111-8111-111111111111";
    const account = "22222222-2222-4222-8222-222222222222";
    const configDir = `${workspace}/claude-home`;
    const synced = `${configDir}/skills/synced`;
    yield* fileSystem.makeDirectory(`${synced}/${org}_${account}/pdf`, { recursive: true });
    yield* fileSystem.writeFileString(`${synced}/${org}_${account}/pdf/SKILL.md`, "# PDF");
    yield* fileSystem.writeFileString(`${synced}/.bucket-${org}_${account}`, "");
    yield* fileSystem.writeFileString(
      `${configDir}/.claude.json`,
      JSON.stringify({ oauthAccount: { organizationUuid: org, accountUuid: account } }),
    );
    const snapshot = yield* probeClaudeWorkspaceSnapshot(
      yield* decodeClaudeSettings({ binaryPath: "claude", homePath: configDir }),
      { skills: [], slashCommands: [] } as unknown as ServerProvider,
      workspace,
      { PATH: hostPath, HOME: workspace },
    );
    assert.deepEqual(
      snapshot.skills.map((skill) => skill.name),
      ["anthropic-skills:pdf"],
    );
    assert.deepEqual(
      snapshot.slashCommands.map((command) => command.name),
      ["compact", "usage", "deploy"],
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
