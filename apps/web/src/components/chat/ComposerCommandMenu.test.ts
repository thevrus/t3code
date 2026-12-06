import { ProviderDriverKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type ComposerCommandItem, groupComposerMenuItems } from "./ComposerCommandMenu";

const provider = ProviderDriverKind.make("claudeAgent");

const command = (name: string, custom?: true): ComposerCommandItem => ({
  id: `provider-slash-command:${name}`,
  type: "provider-slash-command",
  provider,
  command: { name, ...(custom ? { custom } : {}) },
  label: `/${name}`,
  description: "",
});

const skill = (name: string): ComposerCommandItem => ({
  id: `skill:${name}`,
  type: "skill",
  provider,
  skill: { name, path: `/skills/${name}/SKILL.md`, enabled: true },
  label: `/skill:${name}`,
  description: "",
});

const groupIds = (groups: ReturnType<typeof groupComposerMenuItems>) =>
  groups.map((group) => [group.key, group.items.map((item) => item.id)]);

describe("groupComposerMenuItems", () => {
  it("heads the browsed slash menu with commands, then skills", () => {
    expect(
      groupIds(
        groupComposerMenuItems("slash-command", [
          command("rename"),
          skill("review"),
          skill("plan"),
        ]),
      ),
    ).toEqual([
      ["commands", ["provider-slash-command:rename"]],
      ["skills", ["skill:review", "skill:plan"]],
    ]);
  });

  it("keeps a ranked search, where skills and commands interleave, as one list", () => {
    expect(
      groupIds(
        groupComposerMenuItems("slash-command", [
          command("rename"),
          skill("review"),
          command("recap"),
        ]),
      ),
    ).toEqual([
      ["all", ["provider-slash-command:rename", "skill:review", "provider-slash-command:recap"]],
    ]);
  });

  it("files a user's own provider commands under skills, not built-in commands", () => {
    expect(
      groupIds(
        groupComposerMenuItems("slash-command", [
          command("rename"),
          command("deploy", true),
          skill("review"),
        ]),
      ),
    ).toEqual([
      ["commands", ["provider-slash-command:rename"]],
      ["skills", ["provider-slash-command:deploy", "skill:review"]],
    ]);
  });

  it("keeps the headings for a search whose matches still sit apart", () => {
    expect(
      groupIds(groupComposerMenuItems("slash-command", [command("review"), skill("reviewer")])),
    ).toEqual([
      ["commands", ["provider-slash-command:review"]],
      ["skills", ["skill:reviewer"]],
    ]);
  });

  it("adds no heading when only one kind is listed", () => {
    expect(groupIds(groupComposerMenuItems("skill", [skill("review")]))).toEqual([
      ["all", ["skill:review"]],
    ]);
  });
});
