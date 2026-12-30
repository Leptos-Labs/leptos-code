// Some fonts draw circles in an empty braille cell, so those are spaces.
const art = [
  " ⣤⣤⡄  ⢀⣀     ",
  "⢸⣿⣿⣿  ⣾⣿⡇    ",
  "⢸⣿⣿⣿  ⣿⣿⣇⣀⣀⡀ ",
  "⢸⣿⣿⣿  ⠻⣿⣿⣿⣿⠿ ",
  "⢸⣿⣿⣿         ",
  "⢸⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⡄",
  " ⠛⠿⠿⠿⠿⠿⠿⠿⠿⠿⠟⠁",
]
const SMALL_L = { rows: 5, from: 5 }

export const NAME = "Leptos Code"
export const colors = { big: "#bc9eff", small: "#9e75ef" }

/** The mark as rows of a part in the light color and a part in the dark one. */
export const logo = art.map((row, y) =>
  y < SMALL_L.rows ? { big: row.slice(0, SMALL_L.from), small: row.slice(SMALL_L.from) } : { big: row, small: "" },
)

/** The mark in three rows, for where there is little room. */
export const small = ["█ ▗▖  ", "█ ▐▙▄ ", "▙▄▄▄▖ "]
