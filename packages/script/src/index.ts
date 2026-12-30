import semver from "semver"
import path from "path"

const rootPkgPath = path.resolve(import.meta.dir, "../../../package.json")
const rootPkg = await Bun.file(rootPkgPath).json()
const expectedBunVersion = rootPkg.packageManager?.split("@")[1]

if (!expectedBunVersion) {
  throw new Error("packageManager field not found in root package.json")
}

// relax version requirement
const expectedBunVersionRange = `^${expectedBunVersion}`

if (!semver.satisfies(process.versions.bun, expectedBunVersionRange)) {
  throw new Error(`This script requires bun@${expectedBunVersionRange}, but you are using bun@${process.versions.bun}`)
}

const own = await Bun.file(path.resolve(import.meta.dir, "../../leptos/package.json")).json()
const CHANNEL = process.env["OPENCODE_CHANNEL"] || "latest"
const VERSION: string = process.env["OPENCODE_VERSION"] || own.version

export const Script = {
  channel: CHANNEL,
  version: VERSION,
  preview: CHANNEL !== "latest",
}
