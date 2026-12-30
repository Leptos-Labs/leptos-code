export * as PermissionOwn from "./own.js"

import type { Document } from "@opencode/schema/config"
import type { Permission } from "@opencode/schema/permission"
import path from "node:path"
import { ConfigDiscovery } from "../config/discovery.js"
import { ConfigIntegration } from "../config/integration.js"
import { PermissionPolicy } from "./policy.js"

// Every agent gets the rules of all config files in one list, the project's after the user's, so a cloned project
// could allow anything. Rules that aren't in here never loosen what Leptos Code asks about: a new source of rules
// is not trusted until it is marked.
const own = new WeakSet<Permission.Rule>()

/** Whether a config file is the user's or the administrator's, and not one of the project that is open. */
export function isOwn(document: Document, folders: { readonly config: string; readonly home: string }) {
  if (document instanceof ConfigIntegration.WellKnownDocument) return false
  // Settings from the environment or from managed preferences have no file.
  if (document.path === undefined) return true
  const file = path.resolve(document.path)
  const explicit = process.env.OPENCODE_CONFIG
  return (
    [folders.config, path.join(folders.home, ".opencode"), ConfigDiscovery.systemDirectory()].some((folder) =>
      file.startsWith(folder + path.sep),
    ) ||
    path.dirname(file) === folders.home ||
    (explicit !== undefined && file === path.resolve(explicit))
  )
}

export function mark(rules: Permission.Ruleset) {
  for (const rule of rules) own.add(rule)
  return rules
}

/** What the user's own rules say of each resource: the last one that matches, or `undefined`. */
export function rulesFor(
  agent: Permission.Ruleset,
  session: Permission.Ruleset,
  action: string,
  resources: readonly string[],
  options?: PermissionPolicy.EvaluateOptions,
) {
  const rules = [...agent.filter((rule) => own.has(rule)), ...session]
  return resources.map((resource) => PermissionPolicy.matchLast(rules, action, resource, options))
}
