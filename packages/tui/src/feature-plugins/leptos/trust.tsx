import { Trust } from "@leptos/code/trust"
import { Plugin } from "@opencode/plugin/tui"
import type { LocationRef } from "@opencode/client"
import { relative } from "node:path"
import { createEffect, createMemo, on } from "solid-js"

/** Asks whether a folder with settings of its own can be trusted. Until then they are left out. */
export default Plugin.define({
  id: "leptos.trust",
  setup(context) {
    const rpc = context.client.rpc(Trust.Definition)
    const asked = new Set<string>()
    const failed = (error: unknown) =>
      context.ui.toast.show({ message: error instanceof Error ? error.message : String(error), variant: "error" })

    // (a server that just started may need a moment)
    const leftOut = async (location: LocationRef, tries = 5): Promise<readonly Trust.Folder[]> => {
      try {
        return (await rpc.leftOut({}, { location })).folders
      } catch (error) {
        if (tries < 2) throw error
        await new Promise((resolve) => setTimeout(resolve, 1000))
        return leftOut(location, tries - 1)
      }
    }
    const ask = async (location: LocationRef, isWanted: boolean) => {
      const folders = await leftOut(location)
      if (!folders.length) {
        if (isWanted) context.ui.toast.show({ message: "This folder has no settings that are left out." })
        return
      }
      const files = folders.flatMap(({ folder, settings }) =>
        settings.map((name) => relative(location.directory, `${folder}/${name}`)),
      )
      const isTrusted = await context.ui.dialog.confirm({
        title: "Do you trust this folder?",
        message: [
          "It has settings of its own:",
          ...files.map((file) => `  ${file}`),
          "",
          "They can start programs on this computer as soon as the folder is open. Only say yes when you know who made them.",
        ].join("\n"),
        label: { cancel: "Leave them out", confirm: "Trust this folder" },
        active: "cancel",
      })
      if (!isTrusted) {
        context.ui.toast.show({ message: "The folder's own settings are left out. /trust asks again.", duration: 6000 })
        return
      }
      await rpc.trust({ folders: folders.map(({ folder }) => folder) }, { location })
      await context.client.location.reload()
      context.ui.toast.show({ message: "The folder's own settings are used now.", variant: "success" })
    }

    context.ui.slot({
      append: "app",
      render() {
        const place = createMemo((): LocationRef | undefined => {
          const route = context.ui.router.current()
          return (route.type === "session" && context.data.session.get(route.sessionID)?.location) || context.location
        })
        createEffect(
          on(
            () => place()?.directory,
            (directory) => {
              const location = place()
              if (!directory || !location || asked.has(directory)) return
              asked.add(directory)
              void ask(location, false).catch(failed)
            },
          ),
        )
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "leptos.trust",
              title: "Trust this folder",
              description: "Use the settings that this folder brings along",
              group: "System",
              palette: true,
              slash: { name: "trust" },
              run: () => {
                const location = place()
                if (location) void ask(location, true).catch(failed)
              },
            },
          ],
        }))
        return null
      },
    })
  },
})
