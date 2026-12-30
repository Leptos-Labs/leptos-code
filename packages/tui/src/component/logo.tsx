import { TextAttributes } from "@opentui/core"
import { For, Show } from "solid-js"
import { useTheme } from "../context/theme"
import { colors, logo, NAME } from "../logo"
import { useTerminalDimensions } from "../util/terminal-dimensions"

const ROWS_FOR_ART = 24
const ROWS_FOR_NAME = 12

export function Logo() {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  return (
    <Show when={dimensions().height >= ROWS_FOR_NAME}>
      <box alignItems="center">
        <Show when={dimensions().height >= ROWS_FOR_ART}>
          <For each={logo}>
            {(row) => (
              <text selectable={false}>
                <span style={{ fg: colors.big }}>{row.big}</span>
                <span style={{ fg: colors.small }}>{row.small}</span>
              </text>
            )}
          </For>
          <box height={1} />
        </Show>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD} selectable={false}>
          {NAME}
        </text>
      </box>
    </Show>
  )
}
