export * as SecretFiles from "./secret-files.js"

import { isSecret } from "./auto/code-paths.js"

/** Whether a file may hold passwords or keys, going by its name and place. */
export const has = (path: string) => isSecret(path)
