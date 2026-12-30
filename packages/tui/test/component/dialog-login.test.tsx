/** @jsxImportSource @opentui/solid */
import { InputRenderable, TextareaRenderable } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { onMount } from "solid-js"
import { DialogLogin, DialogLogout } from "../../src/component/dialog-login"
import { ConfigProvider } from "../../src/config"
import { ClientProvider } from "../../src/context/client"
import { DataProvider, useData } from "../../src/context/data"
import { Keymap } from "../../src/context/keymap"
import { LocationProvider } from "../../src/context/location"
import { ThemeProvider } from "../../src/context/theme"
import { DialogProvider, useDialog } from "../../src/ui/dialog"
import { Toast, ToastProvider } from "../../src/ui/toast"
import { emptyThemeSource } from "../fixture/fixture"
import { createApi, createEventStream, createFetch, json } from "../fixture/tui-client"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("a refused key is not kept", async () => {
  await using login = await open(() => <DialogLogin />, { problem: "Anthropic doesn't take this key" })
  await login.choose("claude")
  await login.app.mockInput.typeText("sk-wrong")
  login.app.mockInput.pressEnter()

  await login.app.waitForFrame((frame) => frame.includes("Anthropic doesn't take this key"))
  expect(login.requests).toEqual([["check", { provider: "anthropic", key: "sk-wrong" }]])
})

test("a key is checked first and then kept", async () => {
  await using login = await open(() => <DialogLogin />)
  await login.choose("claude")
  await login.app.mockInput.typeText(" sk-mine ")
  login.app.mockInput.pressEnter()

  await login.app.waitFor(() => login.requests.length === 2)
  expect(login.requests).toEqual([
    ["check", { provider: "anthropic", key: "sk-mine" }],
    ["/api/integration/anthropic/connect/key", { key: "sk-mine" }],
  ])
})

test("offers Leptos and the providers of the short list, and nothing else", async () => {
  await using login = await open(() => <DialogLogin />)
  const frame = login.app.captureCharFrame()

  expect(frame).toContain("the models of a Leptos server")
  expect(frame).toContain("Anthropic")
  expect(frame).not.toContain("Somebody Else")
})

test("signing out removes every key of that provider", async () => {
  await using logout = await open(() => <DialogLogout />, { keys: ["cred_one", "cred_two"] })
  expect(logout.app.captureCharFrame()).toContain("2 keys")
  logout.app.mockInput.pressEnter()

  await logout.app.waitForFrame((frame) => frame.includes("Signed out of Anthropic"))
  expect(logout.requests.map(([path]) => path).sort()).toEqual(["/api/credential/cred_one", "/api/credential/cred_two"])
})

async function open(dialog: () => any, given: { problem?: string; keys?: string[] } = {}) {
  const requests: [string, unknown?][] = []
  const directory = process.cwd()
  const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
  const calls = createFetch(async (url, request) => {
    if (url.pathname === "/api/rpc/leptos/status") return json({ output: { url: "", signedIn: false } })
    if (url.pathname === "/api/rpc/leptos.keys/check") {
      requests.push(["check", ((await request.json()) as { input: unknown }).input])
      return json({ output: { problem: given.problem ?? "" } })
    }
    if (url.pathname === "/api/integration") {
      const connections = (given.keys ?? []).map((id) => ({ type: "credential", method: "key", id, label: id }))
      const methods = [{ type: "key", label: "API key" }]
      return json({
        location,
        data: [
          { id: "somebody-else", name: "Somebody Else", methods, connections: [] },
          { id: "anthropic", name: "Anthropic", methods, connections },
        ],
      })
    }
    if (url.pathname === "/api/model" || url.pathname === "/api/provider") return json({ location, data: [] })
    if (url.pathname.endsWith("/connect/key") || request.method === "DELETE") {
      requests.push(request.method === "POST" ? [url.pathname, await request.json()] : [url.pathname])
      return new Response(null, { status: 204 })
    }
    return undefined
  }, createEventStream())

  function Probe() {
    const data = useData()
    const dialogs = useDialog()
    onMount(() => void data.location.integration.sync().then(() => dialogs.replace(dialog)))
    return null
  }

  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <Keymap.Provider>
            <ToastProvider>
              <ClientProvider api={createApi(calls.fetch)}>
                <DataProvider directory={directory}>
                  <LocationProvider>
                    <ThemeProvider mode="dark" source={emptyThemeSource}>
                      <DialogProvider>
                        <Probe />
                      </DialogProvider>
                      <Toast />
                    </ThemeProvider>
                  </LocationProvider>
                </DataProvider>
              </ClientProvider>
            </ToastProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 30, kittyKeyboard: true, targetFps: 60 },
  )
  app.renderer.start()
  await app.waitForFrame((frame) => frame.includes("Anthropic"))
  await app.waitFor(() => app.renderer.currentFocusedEditor instanceof InputRenderable)
  return {
    app,
    requests,
    async choose(words: string) {
      await app.mockInput.typeText(words)
      await app.waitForFrame((frame) => !frame.includes("the models of a Leptos server"))
      app.mockInput.pressEnter()
      await app.waitForFrame((frame) => frame.includes("Your Anthropic key"))
      await app.waitFor(() => app.renderer.currentFocusedEditor instanceof TextareaRenderable)
    },
    [Symbol.asyncDispose]: async () => app.renderer.destroy(),
  }
}
