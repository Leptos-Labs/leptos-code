import { Others } from "@leptos/code/others"
import { Plugin } from "@opencode/plugin/tui"
import { errorMessage } from "../../util/error"

const HELP = `A plugin is a set of skills, commands and helper agents that someone else made for Claude Code or Cursor.

/plugin add <plugin>  shows what is in it and asks first
/plugin search <word>  searches the catalogs of Anthropic and Cursor
/plugin update, off, on or remove <name>

<plugin> is a name from the catalogs, owner/repo on GitHub, an address on GitHub, GitLab or Codeberg, or a folder like ./my-plugin.`

const VERBS: Record<string, string> = {
  install: "add",
  uninstall: "remove",
  rm: "remove",
  delete: "remove",
  enable: "on",
  disable: "off",
  upgrade: "update",
  find: "search",
}

type Choice = "find" | "add" | "help" | { readonly plugin: Others.Shown }
type Change = "on" | "off" | "servers on" | "servers off" | "remove"

const aboutOf = (one: Others.Shown) => (one.wrong ? `broken: ${one.wrong}` : one.about)

/** The dialogs for the plugins of others. The server does the work, and says in `problem` what went wrong. */
function createDialogs({ ui, client, location, data }: Plugin.Context) {
  const rpc = client.rpc(Others.Definition)
  const here = () => {
    const route = ui.router.current()
    const session = route.type === "session" ? data.session.get(route.sessionID)?.location : undefined
    const place = session ?? location ?? data.location.default()
    return place ? { location: place } : undefined
  }
  const fail = (problem: string) => ui.dialog.alert({ title: "Plugins", message: problem })
  const tell = (message: string) => ui.toast.show({ message, variant: "success" })

  async function change(name: string, what: Change, said: string) {
    const { problem } = await rpc.change({ name, what }, here())
    if (problem) return fail(problem)
    tell(said)
  }

  async function get(what: "add" | "update", name: string) {
    ui.toast.show({ message: `Getting ${name}…` })
    const one = await rpc.prepare({ what, name }, here())
    if (one.problem) return fail(one.problem)
    if (!one.key) return tell(`${name} is up to date`)
    ui.dialog.set({ size: "large" })
    const title = what === "add" ? `Add ${one.name}?` : `Update ${one.name}?`
    const answer = ui.dialog.confirm({
      title,
      message: one.lines.join("\n"),
      label: { confirm: what === "add" ? "Add" : "Update", cancel: "Cancel" },
    })
    ui.dialog.set({ size: "large" })
    const yes = (await answer) === true
    const { problem } = await rpc.answer({ key: one.key, yes }, here())
    if (problem) return fail(problem)
    if (yes) tell(what === "add" ? `Added ${one.name}. Type / to see its commands` : `Updated ${one.name}`)
  }

  async function find(typed?: string) {
    const text = typed ?? (await ui.dialog.prompt({ title: "Search the catalogs", placeholder: "a word, or nothing for all" }))
    if (text === undefined) return
    ui.toast.show({ message: "Searching the catalogs of Anthropic and Cursor…" })
    const { plugins, problem } = await rpc.search({ text }, here())
    if (!plugins.length) return fail(problem || "Nothing found. A repository on GitHub can be added as owner/repo.")
    const name = await ui.dialog.select({
      title: `${plugins.length} found`,
      options: plugins.map((one) => ({ title: one.name, value: one.name, description: one.about })),
    })
    if (name) await get("add", name)
  }

  async function switchServers(one: Others.Shown) {
    if (one.usesServers) return change(one.name, "servers off", `The MCP servers of ${one.name} are off`)
    const yes = await ui.dialog.confirm({
      title: `Turn on the MCP servers of ${one.name}?`,
      message: [...one.servers, "", "They start with Leptos Code from now on, until you turn them off."].join("\n"),
      label: { confirm: "Turn on", cancel: "Cancel" },
    })
    if (yes) await change(one.name, "servers on", `The MCP servers of ${one.name} are on`)
  }

  async function open(one: Others.Shown) {
    const options = [
      ...(one.wrong ? [] : [{ title: one.isOn ? "Turn off" : "Turn on", value: "switch" as const, description: "" }]),
      ...(one.servers.length && one.isOn
        ? [{ title: `Turn ${one.usesServers ? "off" : "on"} its MCP servers`, value: "servers" as const }]
        : []),
      ...(one.isOwn ? [{ title: "Update", value: "update" as const }, { title: "Remove", value: "remove" as const }] : []),
    ]
    const what = await ui.dialog.select<"switch" | "servers" | "update" | "remove">({ title: one.name, options })
    if (what === "switch") return change(one.name, one.isOn ? "off" : "on", `${one.name} is ${one.isOn ? "off" : "on"}`)
    if (what === "servers") return switchServers(one)
    if (what === "update") return get("update", one.name)
    if (what === "remove") return remove(one.name)
  }

  async function remove(name: string) {
    const yes = await ui.dialog.confirm({ title: `Remove ${name}?`, message: "Its files are deleted from Leptos Code." })
    if (yes) await change(name, "remove", `Removed ${name}`)
  }

  async function menu() {
    const { plugins } = await rpc.list({}, here())
    const choice = await ui.dialog.select<Choice>({
      title: "Plugins from others",
      options: [
        ...plugins.map((plugin) => ({
          title: plugin.name,
          value: { plugin },
          description: aboutOf(plugin),
          footer: plugin.isOn || plugin.wrong ? plugin.from : "off",
          category: "Yours",
        })),
        { title: "Search the catalogs", value: "find", description: "of Anthropic and Cursor", category: "Add" },
        { title: "Add from an address or a folder", value: "add", category: "Add" },
        { title: "What is this?", value: "help", category: "Add" },
      ],
    })
    if (choice === "find") return find()
    if (choice === "help") return ui.dialog.alert({ title: "Plugins from others", message: HELP })
    if (choice === "add") {
      const name = await ui.dialog.prompt({ title: "Add a plugin", placeholder: "owner/repo, https://… or ./folder" })
      return name?.trim() ? get("add", name.trim()) : undefined
    }
    if (choice) return open(choice.plugin)
  }

  return function run(typed: string) {
    const [verb = "", ...rest] = typed.trim().split(/\s+/).filter(Boolean)
    const what = VERBS[verb] ?? verb
    const name = rest.join(" ")
    const work = () => {
      if (!what || what === "list") return menu()
      if (what === "search") return find(name)
      if (name && (what === "add" || what === "update")) return get(what, name)
      if (name && (what === "on" || what === "off")) return change(name, what, `${name} is ${what}`)
      if (name && what === "remove") return remove(name)
      return ui.dialog.alert({ title: "Plugins from others", message: HELP })
    }
    void work().catch((error) => fail(errorMessage(error)))
  }
}

export default Plugin.define({
  id: "leptos.others",
  setup(context) {
    const run = createDialogs(context)
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "leptos.plugins",
          title: "Plugins from others",
          description: "Skills and commands made for Claude Code and Cursor",
          group: "Leptos",
          palette: true,
          slash: { name: "plugin", arguments: true },
          run: (input) => run(input ?? ""),
        },
      ],
    }))
  },
})
