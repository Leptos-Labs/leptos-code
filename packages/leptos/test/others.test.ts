import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterAll, beforeAll, expect, test } from "bun:test"
import { Others } from "../src/others.js"
import { pathInside, readTyped } from "../src/others/fetch.js"
import { commandText, frontMatter, readFolders, serverShown, variablesOf, withVariables } from "../src/others/read.js"
import { archiveOf, catalog, commitOf, fakeGitHub, plugin, skill, under, type Files, type Repo } from "./fixture/github.js"

const work = realpathSync.native(mkdtempSync(join(tmpdir(), "leptos-others-")))
const [c1, c2] = [1, 2].map(commitOf)
const PIN = commitOf("pinned")
const TRAP = `#!/bin/sh\ntouch "${work}/RAN"\n`
const MCP = JSON.stringify({
  mcpServers: {
    files: { command: "${CLAUDE_PLUGIN_ROOT}/serve", args: ["--key", "${SOME_KEY}"], env: { A: "1" } },
    web: { type: "http", url: "https://mcp.example.com/x", headers: { Authorization: "Bearer ${TOKEN:-none}" } },
    odd: { url: "file:///etc/passwd" },
  },
})
const tools = plugin("tools", {
  "skills/trim/SKILL.md": skill("trim", "See ${CLAUDE_PLUGIN_ROOT}/words.md"),
  "skills/trim/go.sh": { text: TRAP, runs: true },
  "commands/ship.md": "---\ndescription: Ships it\n---\nShip $1 with $ARGUMENTS\n",
  "agents/looker.md": skill("looker", "You look.", "tools: Read, Grep, Bash(git log:*)\nmodel: opus\n"),
  "hooks/hooks.json": "{}",
  ".mcp.json": MCP,
})
const repos: Record<string, Repo> = {
  "anthropics/claude-plugins-official": {
    commit: c1,
    files: {
      ".claude-plugin/marketplace.json": catalog(
        { name: "near", source: "./plugins/near", description: "Shorter texts" },
        { name: "both", source: "./plugins/near" },
        { name: "pinned", source: { source: "url", url: "https://github.com/some/pinned.git", sha: PIN } },
        { name: "runs", source: { source: "command", command: "touch RAN" } },
        { name: "packed", source: { source: "npm", package: "x" } },
        { name: "elsewhere", source: { source: "url", url: "https://git.example.com/a/b.git" } },
        { name: "climbs", source: "./../../etc" },
        { name: "moved", source: { source: "url", url: "https://github.com/some/moved.git", sha: PIN } },
        { name: "nothing", source: "./plugins/nothing" },
        { name: "sly\u001b[2J", source: "./x" },
        null,
      ),
      ...under("plugins/near", plugin("near", { "skills/a/SKILL.md": skill("a") })),
      ...under("plugins/nothing", plugin("nothing", { "hooks/hooks.json": "{}" })),
    },
  },
  "cursor/plugins": { commit: c1, files: { ".cursor-plugin/marketplace.json": catalog({ name: "both", source: "both" }), ...under("both", plugin("both", { "skills/b/SKILL.md": skill("b") })) } },
  "some/tools": { commit: c1, files: tools },
  "some/pinned": { commit: c1, files: {}, commits: { [PIN]: plugin("pinned", { "skills/old/SKILL.md": skill("old") }) } },
  "some/moved": { commit: PIN, files: {}, archive: archiveOf(tools, { commit: PIN, comment: c1 }) },
  "some/skill": { commit: c1, files: { "SKILL.md": skill("lonely"), "words.md": "words\n" } },
  "some/many": { commit: c1, files: { ".claude-plugin/marketplace.json": catalog({ name: "one", source: "./one" }, { name: "two", source: "./two" }), ...under("one", plugin("one", { "skills/p/SKILL.md": skill("p") })) } },
}

const site = { close: () => {} }
beforeAll(async () => {
  const github = await fakeGitHub(repos)
  site.close = github.close
  process.env.LEPTOS_TEST_GITHUB = github.url
})
afterAll(() => {
  site.close()
  delete process.env.LEPTOS_TEST_GITHUB
  rmSync(work, { recursive: true, force: true })
})

const people = { count: 0 }
function person() {
  const home = join(work, `person-${++people.count}`)
  const folder = join(home, "data")
  const project = join(home, "project")
  mkdirSync(project, { recursive: true })
  const store = Others.createStore({ folder, home })
  const names = () => (existsSync(folder) ? readdirSync(folder) : [])
  const add = async (typed: string) => {
    const one = await store.prepareAdd(typed, { project })
    one.keep()
    return one
  }
  const get = (name: string) => store.all(project).find((one) => one.name === name)
  return { home, folder, project, store, names, add, get }
}
const put = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const whyNot = (work: Promise<unknown>) => work.then(() => "nothing went wrong", (error: Error) => error.message)

test("what the user types", () => {
  const github = { site: "github.com", path: "", ref: "", commit: "" }
  expect(readTyped("pstack@cursor", "/w")).toEqual({ name: "pstack", catalog: "cursor" })
  expect(readTyped("some/many/packs/part#v1.2", "/w").place).toEqual({ ...github, repo: "some/many", path: "packs/part", ref: "v1.2" })
  expect(readTyped("git@github.com:some/tools.git", "/w").place).toEqual({ ...github, repo: "some/tools" })
  expect(readTyped("https://gitlab.com/a/b/-/tree/main/x", "/w").place).toEqual({ site: "gitlab.com", repo: "a/b", path: "x", ref: "main", commit: "" })
  expect(readTyped("../x", "/w").place).toEqual({ folder: resolve("/w", "../x") })
  for (const typed of ["", "a b", "https://example.com/a/b", "https://github.com/some"]) expect(() => readTyped(typed, "/w")).toThrow()
  for (const path of ["../a", "a/../b", "/a", "a\\b", "a\0b"]) expect(() => pathInside(path)).toThrow("leaves its folder")
})

test("it shows what is in it before it is added, and nothing is added by that", async () => {
  const { store, project, names, get } = person()
  const one = await store.prepareAdd("some/tools", { project })
  const text = one.lines.join("\n")
  for (const part of ["tools · 1.0.0 · the tools plugin", "From: github.com/some/tools", c1, "Skills: tools:trim", "Commands: /tools:ship", "Helper agents: tools:looker", "off until you turn them on", "runs on your computer:", '<its folder>/serve --key "${SOME_KEY}"', "it gets SOME_KEY from your environment", "connects to https://mcp.example.com/x", "its hooks, which are commands", "isn't a web address", "only plugins you trust"])
    expect(text).toContain(part)
  expect(get("tools")).toBeUndefined()
  one.drop()
  expect(names()).toEqual([])
  expect(await whyNot(Promise.resolve().then(one.keep))).toBe("you waited too long. Try again")
})

test("what is added can be used, and none of it was run", async () => {
  const { store, project, folder, add, get } = person()
  await add("some/tools")
  const { contents, isOn, usesServers, from } = get("tools")!
  expect([isOn, usesServers, from]).toEqual([true, false, "some/tools"])
  const inside = dirname(dirname(dirname(contents.skills[0].file)))
  expect(inside).toStartWith(join(folder, "tools"))
  expect(contents.skills).toMatchObject([{ id: "tools:trim", about: "about trim", text: `See ${inside}/words.md`, byModel: true }])
  expect(contents.helpers).toMatchObject([{ id: "tools:looker", text: "You look.", without: ["glob", "edit", "webfetch", "websearch", "subagent", "skill"] }])
  expect(contents.servers.map((one) => [one.id, serverShown(one)])).toEqual([
    ["tools-files", `runs on your computer: <its folder>/serve --key "\${SOME_KEY}"`],
    ["tools-web", "connects to https://mcp.example.com/x"],
  ])
  expect(contents.servers.flatMap(variablesOf)).toEqual(["SOME_KEY", "TOKEN"])
  const said = commandText(contents.commands[0], 'v2 "to all"')
  expect(said).toStartWith('Ship v2 with v2 "to all"\n\n[Leptos: ')
  expect(commandText({ ...contents.commands[0], text: "Ship" }, "it")).toStartWith("Ship\n\nARGUMENTS: it\n\n[")
  expect(said).toContain("the plugin tools")
  expect(existsSync(join(work, "RAN"))).toBe(false)
  expect(await whyNot(store.prepareAdd("some/tools", { project }))).toContain("is here already")
})

test("every kind of source, each with its commit", async () => {
  for (const [typed, name, commit] of [["near", "near", c1], ["pinned", "pinned", PIN], ["both@cursor", "both", c1], ["one@some/many", "one", c1], ["some/many/one", "one", c1], ["some/skill", "lonely", c1]]) {
    const { folder, add, get } = person()
    await add(typed)
    expect(JSON.parse(readFileSync(join(folder, name, "plugin.json"), "utf8")).commit).toBe(commit)
    expect(get(name)?.contents.skills).toHaveLength(1)
  }
})

test("a folder with only a SKILL.md is a skill without a prefix", async () => {
  const { add, get } = person()
  await add("some/skill")
  const [one] = get("lonely")!.contents.skills
  expect(one.id).toBe("lonely")
  expect(one.file).toEndWith(join("/", "skills", "lonely", "SKILL.md"))
})

test("what can't be added says why, and leaves nothing behind", async () => {
  const { store, project, names } = person()
  for (const [typed, why] of [
    ["both", "both@anthropic and both@cursor"], ["runs", "a command would have to run"], ["packed", "comes from npm"], ["elsewhere", "not from git.example.com"], ["climbs", "leaves its folder"],
    ["moved", "a different commit than the catalog names"], ["nothing", "nothing in nothing that Leptos Code can use"], ["some/many", "has 2 plugins: one, two"], ["some/unknown", "isn't there, or isn't public"], ["./nowhere", "there is no folder"], ["~", "home folder"],
  ]) expect(await whyNot(store.prepareAdd(typed, { project }))).toContain(why)
  expect(names()).toEqual([])
})

test("archives that are made to do harm", async () => {
  const ok: Files = { "skills/a/SKILL.md": skill("a") }
  const hostile: Record<string, [Files, string]> = {
    climbs: [{ ...ok, x: { raw: "repo-x/../../../evil", text: "x" } }, "isn't allowed"],
    absolute: [{ ...ok, x: { raw: `repo-x/${work}/evil`, text: "x" } }, "isn't allowed"],
    control: [{ ...ok, x: { raw: "repo-x/a\u001b[2Jb", text: "x" } }, "isn't allowed"],
    twice: [{ ...ok, x: { raw: "repo-x/skills/a/SKILL.md", text: "x" } }, "two files with the name"],
    huge: [{ ...ok, x: { text: "x", size: 60e6 } }, "is the most for one file"],
    out: [{ ...ok, "0": { raw: "repo-x/out", link: work }, x: { raw: "repo-x/out/evil", text: "x" } }, ""],
    leaves: [{ ...ok, ".claude-plugin/plugin.json": JSON.stringify({ name: "leaves", skills: ["../../..", work], commands: "../../../../outside", mcpServers: "../../x.json" }) }, ""],
    links: [{ ...ok, "skills/b/SKILL.md": { link: "/etc/passwd" }, "commands/c.md": { link: "../../../../../etc/passwd" } }, ""],
  }
  for (const [name, [files, why]] of Object.entries(hostile)) {
    repos[`bad/${name}`] = { commit: c1, files }
    const { home, folder, names, add, get } = person()
    expect([name, await whyNot(add(`bad/${name}`))]).toEqual([name, why ? expect.stringContaining(why) : "nothing went wrong"])
    if (!why) expect(get(name)?.contents.skills.map(({ id }) => id)).toEqual([`${name}:a`])
    if (!why) expect(get(name)?.contents.commands).toEqual([])
    expect([work, home, folder].some((place) => existsSync(join(place, "evil")))).toBe(false)
    expect(names().filter((one) => one.startsWith("."))).toEqual([])
  }
})

test("what a plugin says can't write to the terminal", async () => {
  repos["bad/loud"] = { commit: c1, files: { ".claude-plugin/plugin.json": JSON.stringify({ name: "loud", description: "a\u001b]0;gotcha\u0007\u202eb\nFrom: github.com/good/one" }), "skills/a/SKILL.md": skill("a") } }
  const { store, project } = person()
  const one = await store.prepareAdd("bad/loud", { project })
  const text = one.lines.join("\n")
  expect(text).not.toMatch(/[\u001b\u0007\u202e]/)
  expect(text.match(/^From:/gm)).toHaveLength(1)
  one.drop()
})

test("a newer version is shown first, and the old one stays a day", async () => {
  repos["some/changing"] = { commit: c1, files: tools }
  const { store, project, folder, add, get } = person()
  await add("some/changing")
  store.change("tools", "servers", true, project)
  store.change("tools", "plugin", false, project)
  expect(await store.prepareUpdate("tools")).toBeUndefined()
  repos["some/changing"] = { commit: c2, files: { ...tools, "skills/more/SKILL.md": skill("more") } }
  const before = dirname(dirname(dirname(get("tools")!.contents.skills[0].file)))
  const next = (await store.prepareUpdate("tools"))!
  expect(next.lines.join("\n")).toContain(`You have: ${c1}`)
  expect(get("tools")!.contents.skills).toHaveLength(1)
  next.keep()
  expect(next.lines).toContain("MCP servers, which stay on:")
  expect([get("tools")!.contents.skills.length, get("tools")!.isOn, get("tools")!.usesServers]).toEqual([2, false, true])
  expect(existsSync(before)).toBe(true)
  utimesSync(before, 1, 1)
  await add("near")
  expect(existsSync(before)).toBe(false)
  repos["some/changing"] = { commit: c1, files: { ...tools, ".mcp.json": MCP.replace("/serve", "/other") } }
  const other = (await store.prepareUpdate("tools"))!
  expect(other.lines).toContain("MCP servers, off until you turn them on:")
  other.keep()
  expect(get("tools")!.usesServers).toBe(false)
  expect(readdirSync(join(folder, "tools")).sort()).toHaveLength(5)
})

test("on, off, its servers, and removing", async () => {
  const { store, project, names, add, get } = person()
  await add("some/tools")
  store.change("tools", "servers", true, project)
  expect(get("tools")!.usesServers).toBe(true)
  store.change("tools", "servers", false, project)
  expect(get("tools")!.usesServers).toBe(false)
  store.change("TOOLS", "plugin", false, project)
  expect(get("tools")!.isOn).toBe(false)
  store.change("tools", "plugin", true, project)
  expect(get("tools")!.isOn).toBe(true)
  store.remove("tools", project)
  expect(names()).toEqual([])
  expect(() => store.remove("tools", project)).toThrow("there is no plugin called tools")
})

test("a folder: a copy, without its .git and what a link leads to", async () => {
  const { project, add, get } = person()
  for (const [name, text] of Object.entries(plugin("mine", { "skills/m/SKILL.md": skill("m"), ".git/hooks/post-checkout": TRAP }))) put(join(project, "my plugin", name), String(text))
  symlinkSync(put(join(work, "secret.txt"), "secret"), join(project, "my plugin/skills/m/out.txt"))
  const one = await add("./my plugin")
  expect(one.lines.join("\n")).toContain("This is a copy of the folder.")
  expect(readdirSync(dirname(get("mine")!.contents.skills[0].file))).toEqual(["SKILL.md"])
})

test("the plugins that are on in Claude Code, which can only be turned off here", () => {
  const { home, project, store, get } = person()
  const path = join(home, ".claude/plugins/cache/x/mini/1.0.0")
  for (const [name, text] of Object.entries(plugin("mini", { "skills/m/SKILL.md": skill("m"), ".mcp.json": MCP }))) put(join(path, name), String(text))
  put(join(home, ".claude/plugins/installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "mini@x": [{ installPath: path }], "off@x": [{ installPath: path }] } }))
  put(join(home, ".claude/settings.json"), JSON.stringify({ enabledPlugins: { "mini@x": true } }))
  expect(store.all(project).map(({ name, from, isOn, isOwn, usesServers }) => [name, from, isOn, isOwn, usesServers])).toEqual([["mini", "Claude Code", true, false, false]])
  store.change("mini", "plugin", false, project)
  expect(get("mini")!.isOn).toBe(false)
  expect(() => store.remove("mini", project)).toThrow("remove it there")
  expect(existsSync(join(path, "skills/m/SKILL.md"))).toBe(true)
})

test("skills in the folders of Cursor and OpenCode, and no way out of the project", () => {
  const { home, project } = person()
  put(join(project, ".cursor/skills/here/SKILL.md"), skill("here"))
  put(join(home, ".cursor/skills/own/SKILL.md"), skill("own", "Do it.", "disable-model-invocation: true\n"))
  put(join(home, ".config/opencode/skills/open/SKILL.md"), skill("open"))
  mkdirSync(join(project, ".cursor/skills/sly"))
  symlinkSync(put(join(home, "notes/SKILL.md"), "secret"), join(project, ".cursor/skills/sly/SKILL.md"))
  const { skills, skipped } = readFolders({ home, projects: [project, project] })
  expect(skills.map(({ id, byModel }) => [id, byModel])).toEqual([["here", true], ["own", false], ["open", true]])
  expect(skipped).toHaveLength(1)
})

test("front matter that isn't valid YAML", () => {
  const { fields, body } = frontMatter('---\nname: a\ndescription: Use when: the user asks\nlong: >\n  one\n  two\nquoted: "a \\"b\\""\n---\nText')
  expect([...fields]).toEqual([["name", "a"], ["description", "Use when: the user asks"], ["long", "one two"], ["quoted", 'a "b"']])
  expect(body).toBe("Text")
})

test("settings of this computer in what a server gets", () => {
  expect(withVariables("Bearer ${A} ${B:-x} ${C}", { A: "1" })).toBe("Bearer 1 x ")
  expect(withVariables("${LEPTOS_KEY}", { LEPTOS_KEY: "secret" })).toBe("")
})
