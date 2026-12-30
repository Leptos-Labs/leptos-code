# Leptos Code

A coding agent in your terminal that uses the models of your own Leptos server.

```bash
curl -fsSL https://raw.githubusercontent.com/Leptos-Labs/leptos-code/main/install.sh | bash
```

Leptos is a self-hosted AI chat app. It isn't public yet, so for now you need an account on somebody's Leptos to use this. It has nothing to do with [the web framework for Rust](https://leptos.dev) of the same name.

Leptos Code is a fork of [OpenCode](https://github.com/anomalyco/opencode) 2.7.0 (MIT). It isn't made by the OpenCode team and has no ties to them; for problems with Leptos Code, use the issues of this repository.

## Install

The line above puts one program, `leptos-code`, in `~/.local/bin`, for Linux (glibc) and macOS, on x64 and arm64. Run it again to update. There is no build for Windows; in WSL it is a Linux program like any other.

It checks the download against the checksums of the [release](https://github.com/Leptos-Labs/leptos-code/releases). The programs are built by [GitHub Actions](.github/workflows/release.yml) from the source of that version.

```bash
leptos-code login leptos.example.com   # shows a code to type on your Leptos website
leptos-code                            # in the folder of your project
```

If you already signed in with `leptos login`, that is enough: both use `~/.config/leptos/config`.

To remove it: `leptos-code service stop`, then delete `~/.local/bin/leptos-code`, `~/.config/leptos-code`, `~/.local/share/leptos-code`, `~/.local/state/leptos-code` and `~/.cache/leptos-code`. Your sessions are in the second one.

## What is different from OpenCode

- **Your Leptos is the only provider.** `/login` and `/logout` take the place of `/connect`. The list of models, their reasoning levels and whether they see pictures come from your server.
- **No web interface**, no pairing, no desktop app.
- **No contact with OpenCode's services**: no model catalog, updater, console, ads for plans or crash reports.
- Its own name, logo, theme, folders (`~/.config/leptos-code`, `~/.local/share/leptos-code`) and port, so it can live next to OpenCode.

## What was added

- **Auto mode** (`/auto`, or `leptos-code run --auto`): a check by a model decides what can go ahead, so you are asked much less. It still asks for what is hard to undo, leaves your computer or touches secrets. `/auto model` picks the model that checks.
- **It asks better in Build.** Looking around in the project is free. Changing files, running programs and files that may hold passwords or keys are asked about. Commands as administrator ask every time and open the password window of your system.
- **Trust.** The settings of a folder (`opencode.json`, `.opencode`) can start programs. They are left out until you said that you trust the folder; `/trust` asks again. They can make the rules for permission stricter, never looser.
- **`/rc`** puts the session on the website of your Leptos, under Code: read along, send messages and answer questions from any device. The website can stop auto mode and never start it.
- **Ultracode** (`/ultracode`, or the word in a message): more thinking, helpers side by side, and two helpers that check the changes before it is done.
- **Going on.** Close the terminal or restart the computer while it works: it goes on when you open Leptos Code again, with that tab in front.
- **Documents**: the text in Word, Excel, PowerPoint, OpenDocument and PDF files (PDF needs `pdftotext`).
- **Plugins for Claude Code and Cursor** (`/plugin`): their skills, commands, helpers and MCP servers. Hooks never run, and MCP servers start only after you turned them on.
- Known keys and passwords are taken out of what commands print before a model sees it.

## Settings

Configuration works as in OpenCode, with your own settings in `~/.config/leptos-code/opencode.json`. Providers in it are left out.

It does use the internet for what you ask it to do (web pages, web search after it has asked you once, MCP servers, plugins), and downloads the highlighter of some languages from GitHub the first time it shows them.

## Work on it

You need [Bun](https://bun.sh) 1.4.4 or newer.

```bash
bun install
packages/cli/bin/leptos-code           # runs from the source
bun turbo typecheck
cd packages/leptos && bun test
```

To build the program for this computer, in `packages/cli/dist`:

```bash
bun run --cwd packages/cli build --single --skip-install
```

The build downloads ripgrep, which searches in files, to put it in the program. With `--skip-ripgrep` it uses the `rg` of your computer.

A release: raise the version in `packages/leptos/package.json`, commit, and push a tag with that version, like `v0.1.0`.

`git diff upstream main` shows everything that was changed. To take over a new OpenCode version, commit it on the `upstream` branch and merge that into `main`.

## Licence

MIT, see [LICENSE](LICENSE). Copyright of OpenCode's code stays with its authors.
