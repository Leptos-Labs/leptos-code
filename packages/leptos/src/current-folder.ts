export * as CurrentFolder from "./current-folder.js"

type Env = Record<string, string | undefined>
const BY_US = "LEPTOS_HID_CURRENT_FOLDER"

/** For Leptos Code itself: Windows looks for a program in the folder it is in first, also when a project has a git.exe there. */
export function leaveOutOfSearch(env: Env) {
  if (process.platform !== "win32" || env.NoDefaultCurrentDirectoryInExePath) return
  Object.assign(env, { NoDefaultCurrentDirectoryInExePath: "1", [BY_US]: "1" })
}

/** For the commands it starts: the scripts of a project may count on what Windows does by itself. */
export function putBackInSearch(env: Env) {
  if (env[BY_US]) delete env.NoDefaultCurrentDirectoryInExePath
  delete env[BY_US]
}
