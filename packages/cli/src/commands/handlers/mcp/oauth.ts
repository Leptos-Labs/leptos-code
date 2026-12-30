import { log, spinner, text } from "@clack/prompts"
import { Effect } from "effect"
import type { FormAnswer, IntegrationInfo, OpenCodeClient } from "@opencode/client"
import { openUrl, prompt, requireInteractive } from "../../../ui/prompt"
import { errorMessage } from "../../../util/error"
import { location, request, type ConnectMethod } from "../auth/shared"

export const oauthLogin = Effect.fn("cli.auth.login.oauth")(function* (
  client: OpenCodeClient,
  integration: IntegrationInfo,
  method: Extract<ConnectMethod, { type: "oauth" }>,
  answer?: FormAnswer,
  label?: string,
) {
  const progress = spinner()
  progress.start("Starting authorization...")
  const started = yield* request((signal) =>
    client.integration.oauth.connect(
      { integrationID: integration.id, methodID: method.id, answer, label, location },
      { signal },
    ),
  ).pipe(Effect.tapCause(() => Effect.sync(() => progress.stop("Authentication failed", 1))))
  const attempt = started.data
  yield* Effect.addFinalizer(() =>
    request(() =>
      client.integration.oauth.cancel(
        { integrationID: integration.id, attemptID: attempt.attemptID, location },
        { signal: AbortSignal.timeout(5_000) },
      ),
    ).pipe(Effect.ignore),
  )
  progress.stop("Authorization started")
  log.info(attempt.instructions)
  if (attempt.notice) log.info(attempt.notice)
  log.info(attempt.url)
  if (process.stdin.isTTY && process.stdout.isTTY) yield* openUrl(attempt.url)

  if (attempt.mode === "code") {
    yield* requireInteractive("This login requires an interactive terminal to enter the authorization code")
    const code = yield* prompt<string>(() =>
      text({ message: "Paste the authorization code", validate: (value) => (!value ? "Required" : undefined) }),
    )
    const completing = spinner()
    completing.start("Completing authorization...")
    yield* request((signal) =>
      client.integration.oauth.complete(
        { integrationID: integration.id, attemptID: attempt.attemptID, code, location },
        { signal },
      ),
    ).pipe(
      Effect.tap(() => Effect.sync(() => completing.stop(`Connected to ${integration.name}`))),
      Effect.tapCause(() => Effect.sync(() => completing.stop("Authentication failed", 1))),
    )
    return
  }

  // Clack's spinner captures Ctrl+C and exits the process directly, which would skip the finalizer that
  // cancels the attempt. Waits that can last minutes use plain log lines so Ctrl+C interrupts normally.
  log.step("Waiting for authorization...")
  const wait = waitForOAuth(client, integration.id, attempt.attemptID)
  const status =
    attempt.paste && process.stdin.isTTY && process.stdout.isTTY
      ? yield* Effect.raceFirst(
          wait,
          pasteRedirect(client, integration.id, attempt.attemptID).pipe(Effect.andThen(Effect.never)),
        )
      : yield* wait
  if (status.status === "complete") {
    log.success(`Connected to ${integration.name}`)
    return
  }
  if (status.status === "failed") yield* Effect.fail(new Error(status.message))
  yield* Effect.fail(new Error("Authorization expired"))
})

// Hands the redirect URL to the attempt, which still settles through its status; a rejected paste asks again.
const pasteRedirect = Effect.fn("cli.auth.login.oauth.paste")(function* (
  client: OpenCodeClient,
  integrationID: string,
  attemptID: string,
) {
  while (true) {
    const code = yield* prompt<string>((signal) =>
      text({
        message: "If the browser can't reach this machine, paste the URL it was redirected to",
        validate: (value) => (!value ? "Required" : undefined),
        signal,
      }),
    )
    const pasted = yield* request((signal) =>
      client.integration.oauth.complete({ integrationID, attemptID, code, location }, { signal }),
    ).pipe(
      Effect.as(true),
      Effect.catch((error) => Effect.sync(() => log.error(errorMessage(error))).pipe(Effect.as(false))),
    )
    if (pasted) return
  }
})

const waitForOAuth = Effect.fn("cli.auth.login.oauth.wait")(function* (
  client: OpenCodeClient,
  integrationID: string,
  attemptID: string,
) {
  while (true) {
    const response = yield* request((signal) =>
      client.integration.oauth.status({ integrationID, attemptID, location }, { signal }),
    )
    if (response.data.status !== "pending") return response.data
    yield* Effect.sleep(500)
  }
})
