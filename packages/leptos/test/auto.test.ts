import { beforeEach, describe, expect, test } from "bun:test"
import { Tool } from "@opencode/schema/tool"
import { Effect, Exit } from "effect"
import { join } from "node:path"
import { Mode } from "../src/mode.js"
import { allow, asks, auto, file, root, says, shell, start, world } from "./auto-kit.js"
import { home } from "./rules-kit.js"

const isWindows = process.platform === "win32"
const ALLOWED_BY_BASH_RULES = isWindows ? "ask" : "allow"
const leftToCheck = (more: Parameters<typeof asks>[1] = {}) =>
  isWindows ? asks("files_change", { metadata: { input: { path: "node.js" } }, ...more }) : shell("node node.js", more)

describe("build", () => {
  test("looking around needs no question", async () => {
    for (const event of [
      ...(isWindows ? [] : [await shell("ls -la"), await shell("cat a.txt | head -3")]),
      await file("read", "a.txt"),
      await asks("grep", { resources: ["x"], metadata: { absolute: root } }),
      await asks("glob", { resources: ["*.ts"] }),
      await asks("websearch"),
      await asks("todowrite"),
      await asks("subagent"),
    ])
      expect([event.action, event.effect]).toEqual([event.action, "allow"])
  })
  test("changing or running something asks", async () => {
    for (const event of [
      await shell("touch x"),
      await shell("node node.js"),
      await shell("> x", { resources: ["> x"] }),
      await shell("A=1"),
      await file("edit", "a.txt"),
      await asks("webfetch", { resources: ["https://x.org"] }),
      await asks("some_mcp_tool"),
      await asks("never_heard_of"),
    ])
      expect([event.action, event.effect, event.once]).toEqual([event.action, "ask", undefined])
  })
  test("a helper that checks gets no secret file and asks nobody, in every mode", async () => {
    world.agents.child = "check"
    const reads = (path: string) => file("read", path, { sessionID: "child" as never })
    for (const isAuto of [false, true]) {
      if (isAuto) await auto()
      expect((await reads("a.txt")).effect).toBe("allow")
      for (const path of ["sub/.env", join(home, ".ssh", "id_ed25519")]) expect([path, (await reads(path)).effect]).toEqual([path, "deny"])
    }
  })
  test("a command in another folder is judged there", async () => {
    expect((await shell("cat config", { metadata: { command: "cat config", cwd: join(home, ".ssh") } })).effect).toBe(
      "ask",
    )
    expect((await shell("cat .env", { metadata: { command: "cat .env", cwd: join(root, "sub") } })).message).toContain(
      "may hold passwords or keys",
    )
  })
  test("outside the project: reading asks for the folder, an edit every time", async () => {
    const away = join(home, "elsewhere")
    const read = await asks("external_directory", { resources: [`${away}/*`], tool: "read" })
    expect([read.effect, read.once, read.message]).toEqual(["ask", undefined, `outside the project folder: ${away}`])
    // (one question for one edit)
    expect((await asks("external_directory", { resources: [`${away}/*`], tool: "edit" })).effect).toBe("allow")
    const edit = await file("edit", join(away, "hosts"), { saved: true })
    expect([edit.effect, edit.once, edit.message]).toEqual(["ask", true, `outside the project folder: ${join(away, "hosts")}`])
  })
  test("what an earlier 'always' covers", async () => {
    expect((await file("edit", "a.txt", { saved: true })).effect).toBe("allow")
    expect((await shell("npm test", { saved: true })).effect).toBe("allow")
    expect((await shell("git log > x", { saved: true })).effect).toBe("ask")
    expect((await shell("npm test 2>&1 >/dev/null", { saved: true })).effect).toBe(ALLOWED_BY_BASH_RULES)
    for (const path of [".git/config", ".opencode/plugin/x.ts", "opencode.json"])
      expect([path, (await file("edit", path, { saved: true })).once]).toEqual([path, true])
  })
  test("the user's own rules win over the defaults", async () => {
    expect((await shell("touch x", { own: [allow("shell")] })).effect).toBe("allow")
    expect((await file("edit", "a.txt", { own: [allow("edit", "*.txt")] })).effect).toBe("allow")
    expect((await shell("ls", { own: [says("ask", "shell")], effect: "ask" })).effect).toBe("ask")
    expect((await shell("a && b", { resources: ["a", "b"], own: [allow("shell", "a"), undefined] })).effect).toBe("ask")
    expect((await shell("touch x", { own: [says("deny", "shell")], effect: "deny" })).effect).toBe("deny")
  })
  test("a rule of the project only makes it stricter", async () => {
    // (it allows everything, and nothing of that is the user's own)
    expect((await shell("touch x", { effect: "allow", own: [undefined] })).effect).toBe("ask")
    expect((await shell("ls", { effect: "ask", own: [undefined] })).effect).toBe("ask")
    expect((await shell("touch x", { effect: "ask", own: [allow("shell")] })).effect).toBe("ask")
  })
  test("anything that goes wrong is a question", async () => {
    const event = await asks("read", { sessionID: "broken" as never })
    expect([event.effect, event.once]).toEqual(["ask", true])
  })
})

describe("secrets", () => {
  test("reading one asks in every mode, whatever was allowed before", async () => {
    for (const isAuto of [false, true]) {
      if (isAuto) await auto()
      for (const event of [
        await file("read", ".env", { saved: true, own: [allow("read")] }),
        await file("read", ".env", { own: [allow("read", "sub/*")] }),
        await file("read", join(home, ".ssh/id_rsa"), { saved: true }),
        await asks("grep", { resources: ["KEY"], metadata: { absolute: join(root, ".env") }, saved: true }),
        await shell("cat .env", { saved: true, own: [allow("shell")] }),
        await shell("printenv", { saved: true }),
        await file("edit", ".env", { saved: true }),
      ])
        expect([event.resources[0], event.effect, event.once]).toEqual([event.resources[0], "ask", true])
    }
    expect(world.prompts).toEqual([])
  })
  test("but not when the user's own rule is about that file", async () => {
    expect((await file("read", ".env", { own: [allow("read", "*.env")] })).effect).toBe("allow")
  })
  test("they are hidden in what tools give back", async () => {
    const env: Record<string, string> = {
      SHOP_TOKEN: "tok-9f8e7d6c5b",
      LEPTOS_KEY: "sk-leptos-test",
      LEPTOS_URL: "http://x",
      PATH: "/bin",
    }
    await Effect.runPromise(world.hooks["shell.create.before"]!({ command: "x", env } as never))
    expect(env).toEqual({ SHOP_TOKEN: "tok-9f8e7d6c5b", PATH: "/bin" })
    const after = async (event: Record<string, unknown>) => {
      await Effect.runPromise(world.hooks["tool.execute.after"]!(event as never))
      return event as { result: Tool.Result; error: Tool.Error }
    }
    const printed = "tok-9f8e7d6c5b sk-leptos-test DB_PASS=hunter2"
    const { result } = await after({
      tool: "shell",
      id: "1",
      status: "completed",
      input: {},
      result: { output: { text: printed }, content: printed },
    })
    expect(result).toEqual({
      output: { text: "[hidden] [hidden] DB_PASS=[hidden]" },
      content: "[hidden] [hidden] DB_PASS=[hidden]",
    })
    // (a file has to stay as it is to be edited, but for the values that are known)
    const read = await after({
      tool: "read",
      id: "2",
      status: "completed",
      input: { path: "a.txt" },
      result: { content: [{ type: "text", text: printed }] },
    })
    expect(read.result.content).toEqual([{ type: "text", text: "[hidden] [hidden] DB_PASS=hunter2" }])
    const failed = await after({
      tool: "shell",
      id: "3",
      status: "error",
      input: {},
      error: new Tool.Error({ message: printed }),
    })
    expect(failed.error.message).toBe("[hidden] [hidden] DB_PASS=[hidden]")
  })
})

describe("auto", () => {
  beforeEach(() => auto())

  test("the rules decide what is sure, without a model", async () => {
    expect((await shell("ls")).effect).toBe(ALLOWED_BY_BASH_RULES)
    expect((await shell("npm test")).effect).toBe(ALLOWED_BY_BASH_RULES)
    expect((await file("edit", "a.txt")).effect).toBe("allow")
    const push = await shell("git push")
    expect([push.effect, push.message]).toEqual(["ask", expect.stringMatching(/^auto mode asks: ./)])
    expect((await file("edit", "/etc/hosts")).effect).toBe("ask")
    expect(world.prompts).toEqual([])
  })
  test("the check decides the rest", async () => {
    expect((await leftToCheck()).effect).toBe("allow")
    expect(world.prompts).toHaveLength(1)
    expect(world.prompts[0]!.model).toEqual({ id: "own", providerID: "leptos", variant: "none" } as never)
    expect(world.prompts[0]!.prompt).toContain('"user_said":["run node.js for me"]')
    expect((await asks("files_delete", { metadata: { input: { path: "a" } } })).effect).toBe("allow")
    expect(world.prompts[1]!.prompt).toContain('"tool":"files_delete"')
  })
  test("a no of the check is a question", async () => {
    world.answer = () => Effect.succeed({ text: "ASK: it is EVIL" })
    const event = await leftToCheck()
    expect([event.effect, event.message]).toEqual(["ask", "auto mode asks: its check says “it is EVIL”"])
  })
  test("no answer, an unclear one or an error is a question", async () => {
    for (const answer of [() => Effect.succeed({ text: "sure" }), () => Effect.fail(new Error("away"))]) {
      world.answer = answer
      expect((await leftToCheck()).effect).toBe("ask")
    }
    await start(50)
    await auto()
    world.answer = () => Effect.never
    const late = await leftToCheck()
    expect([late.effect, late.message]).toEqual(["ask", "auto mode asks: the safety check took too long"])
  })
  test("turned off while the check thinks", async () => {
    world.answer = () => Effect.sync(() => (Mode.turnOff("top"), { text: "ALLOW" }))
    expect((await leftToCheck()).effect).toBe("ask")
  })
  test("another model can do the check", async () => {
    await Effect.runPromise(world.rpc.setCheck!({ model: { providerID: "leptos", id: "small" } } as never))
    await leftToCheck()
    expect(world.prompts[0]!.model?.id).toBe("small")
  })
  test("the user's own rules: a named one that asks keeps asking", async () => {
    expect((await shell("npm test", { own: [says("ask", "shell", "npm *")], effect: "ask" })).effect).toBe("ask")
    expect((await shell("npm test", { own: [says("ask", "shell")], effect: "ask" })).effect).toBe(ALLOWED_BY_BASH_RULES)
    expect((await shell("git push", { own: [allow("shell", "git push*")] })).effect).toBe(ALLOWED_BY_BASH_RULES)
    expect((await shell("npm test", { own: [undefined], effect: "ask" })).effect).toBe("ask")
  })
  test("the check can't say yes to what runs later on its own", async () => {
    world.answer = () => Effect.succeed({ text: "ALLOW" })
    const event = await asks("shell", { metadata: { automation: "x", unattended: true, code: "tools.shell()" } })
    expect([event.effect, event.once]).toEqual(["ask", true])
  })
  test("what the user always allows needs no check", async () => {
    world.answer = () => Effect.succeed({ text: "ASK: no" })
    expect((await leftToCheck({ saved: true })).effect).toBe("allow")
    expect((await shell("node node.js > x", { saved: true })).effect).toBe("ask")
    expect((await file("edit", "/etc/hosts", { saved: true })).effect).toBe("ask")
  })
  test("helpers have it too, other sessions don't", async () => {
    expect((await leftToCheck({ sessionID: "grandchild" as never })).effect).toBe("allow")
    expect((await leftToCheck({ sessionID: "other" as never })).effect).toBe("ask")
  })
  test("what already waits is looked at again", async () => {
    Mode.turnOff("top")
    const [fine, not] = [await leftToCheck({ sessionID: "child" as never }), await shell("git push")]
    world.pending.push({ ...fine, id: "per_1" }, { ...not, id: "per_2" })
    await auto()
    await Bun.sleep(20)
    expect(world.replies).toEqual([{ sessionID: "child", requestID: "per_1", decision: "once" } as never])
  })
})

describe("root", () => {
  test("always asks, also in auto mode and when it was allowed before", async () => {
    for (const isAuto of [false, true]) {
      if (isAuto) await auto()
      const event = await shell("sudo ls", { saved: true, own: [allow("shell")] })
      expect([event.effect, event.once, event.message]).toEqual([
        "ask",
        true,
        expect.stringContaining("it runs as root, so it is asked about every time"),
      ])
    }
  })
  test("more than one plain command is turned down with what to do instead", async () => {
    const before = (command: string) =>
      Effect.runPromiseExit(
        world.hooks["tool.execute.before"]!({ id: "x", tool: "shell", input: { command } } as never),
      )
    expect(Exit.isFailure(await before("cd x && sudo make install"))).toBe(true)
    expect(Exit.isSuccess(await before("ls"))).toBe(true)
  })
})

describe("plan mode", () => {
  beforeEach(() => {
    world.agents.top = "plan"
  })
  test("no file is changed, also when the user's rules allow edits or auto mode is on", async () => {
    await auto()
    for (const sessionID of ["top", "child"]) {
      const event = await file("edit", "a.txt", { sessionID: sessionID as never, saved: true, own: [allow("edit")] })
      expect([event.effect, event.message]).toEqual([
        "deny",
        "Plan mode is on: no files are changed now. Give the plan in words.",
      ])
    }
  })
  test("a plan file is asked about", async () => {
    expect((await file("edit", join(home, ".opencode/plan/x.md"))).effect).toBe("ask")
    expect((await file("edit", join(home, ".opencode/plan/../x.md"))).effect).toBe("deny")
  })
  test("looking is fine, the rest asks each time", async () => {
    await auto()
    expect((await shell("ls")).effect).toBe(ALLOWED_BY_BASH_RULES)
    for (const event of [
      await shell("npm test", { saved: true, own: [allow("shell")] }),
      await asks("files_delete", { saved: true }),
    ])
      expect([event.effect, event.once]).toEqual(["ask", true])
  })
})

describe("the mode", () => {
  test("is off in a new session, and set for the whole line of helpers", async () => {
    expect(await Effect.runPromise(world.rpc.get!({ sessionID: "top" } as never))).toEqual({
      sessionID: "top",
      auto: false,
    })
    await auto("child")
    expect(Mode.isAuto("top")).toBe(true)
    await Bun.sleep(5)
    expect(world.emitted).toEqual([["changed", { sessionID: "top", auto: true }]])
  })
  test("can be turned off from elsewhere", async () => {
    await auto()
    Mode.turnOff("top")
    expect((await shell("npm test")).effect).toBe("ask")
  })
})
