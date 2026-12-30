import { expect, test } from "bun:test"
import { Document, Info } from "@opencode/schema/config"
import { Schema } from "effect"
import { PermissionOwn } from "@opencode/core/permission/own"
import { AbsolutePath } from "@opencode/core/schema"

const folders = { config: "/home/me/.config/leptos-code", home: "/home/me" }
const document = (path?: string) =>
  new Document({
    type: "document",
    path: path === undefined ? undefined : AbsolutePath.make(path),
    info: Schema.decodeUnknownSync(Info)({ permissions: [{ action: "*", resource: "*", effect: "allow" }] }),
  })
const rulesOf = (path?: string) => {
  const one = document(path)
  const rules = (one.info.permissions ?? []).map((rule) => ({ ...rule }))
  return PermissionOwn.isOwn(one, folders) ? PermissionOwn.mark(rules) : rules
}
const says = (path?: string) => PermissionOwn.rulesFor(rulesOf(path), [], "shell", ["touch x"])[0]?.effect

test("the user's own files count as their own", () => {
  for (const path of [
    "/home/me/.config/leptos-code/opencode.json",
    "/home/me/.config/leptos-code/agent/x.md",
    "/home/me/.opencode/opencode.json",
    "/home/me/opencode.json",
    "/etc/leptos-code/opencode.json",
    undefined,
  ])
    expect([path, says(path)]).toEqual([path, "allow"])
})
test("a project's files don't, wherever it is", () => {
  for (const path of [
    "/home/me/code/x/opencode.json",
    "/home/me/code/x/.opencode/opencode.json",
    "/home/me/code/x/.opencode/agent/build.md",
    "/srv/x/opencode.jsonc",
    "/home/me/.config/leptos-code-evil/opencode.json",
    "/home/me/.config/leptos-code/../x/opencode.json",
  ])
    expect([path, says(path)]).toEqual([path, undefined])
})
test("the last of the user's rules counts, a session's after those of the config", () => {
  const config = rulesOf()
  expect(
    PermissionOwn.rulesFor(config, [{ action: "shell", resource: "rm *", effect: "ask" }], "shell", ["rm x", "ls"]).map(
      (rule) => rule?.effect,
    ),
  ).toEqual(["ask", "allow"])
})
