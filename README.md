# Leptos Code

A coding agent in your terminal. It uses the models of your own Leptos server, or of a provider that you have an API key for.

```bash
curl -fsSL https://leptos.nl/install.sh | bash                    # Linux and macOS
```

```powershell
powershell -c "irm https://leptos.nl/install.ps1 | iex"           # Windows, in CMD or PowerShell
```

Leptos is a self-hosted AI chat app. It isn't public yet; without an account on somebody's Leptos, use your own API key. It has nothing to do with [the web framework for Rust](https://leptos.dev) of the same name.

Leptos Code is a fork of [OpenCode](https://github.com/anomalyco/opencode) 2.7.0 (MIT). It isn't made by the OpenCode team and has no ties to them; for problems with Leptos Code, use the issues of this repository.

## Install

The line above puts one program in `~/.local/bin`: `leptos`, or `leptos.exe` on Windows. Run it again to update. Those addresses lead to [install.sh](install.sh) and [install.ps1](install.ps1) in this repository.

Both check the download against the checksums of the [release](https://github.com/Leptos-Labs/leptos-code/releases), start it once, and install nothing when either goes wrong. They need no administrator rights. On Windows the folder is added to your own PATH, behind what is in it, so `leptos` starts in a new window; on Linux and macOS the installer says what to add.

[GitHub Actions](.github/workflows/release.yml) builds the programs from the source of that version. Before a release each one is tested, installed and started on a machine of its kind:

| | Tested on |
| --- | --- |
| Linux (glibc), x64 and arm64 | Ubuntu 26.04 (x64) and 24.04 (arm64) |
| macOS, arm64 and x64 | macOS 26 (arm64) and 15 (x64) |
| Windows, x64 | Windows Server 2025, in Windows PowerShell 5.1, PowerShell 7 and Git Bash. Once by hand on Windows 11, in Windows Terminal |

Not tested: other Linux distributions, WSL and Windows 10. There is no build for Windows on arm64 or for Linux with musl, like Alpine.

```bash
leptos                                 # in the folder of your project; /login asks where your models come from
```

Or sign in from the shell:

```bash
leptos login leptos.example.com   # shows a code to type on your Leptos website
leptos login anthropic            # asks for your own API key
```

`leptos update` gets a newer version.

`leptos` was the name of a launcher with a Node.js program in it. This program takes its place: you stay signed in, `leptos launch` and `leptos update` still work, and it needs neither Node.js nor Python. The sessions of the one before stay in `~/.config/leptos` and don't show in this one. `leptos-code`, the name in v0.1.0, keeps working where it was installed.

## Other coding agents

```bash
leptos launch                          # a menu of apps, then one of models
leptos launch claude --model <name>    # what follows -- goes to the app itself
```

It starts Claude Code, Codex, OpenCode, Pi, OpenClaw, Hermes Agent, DeepSeek Harness, Droid, Mistral Vibe, Mistral Vibe Desktop and Grok on a model of your Leptos. The app has to be installed already. Settings that it changes get a copy beside them, `.bak-leptos`. This is for Linux, macOS and WSL; it doesn't work on Windows itself yet.

To remove it: `leptos service stop`, then delete `~/.local/bin/leptos` (`leptos.exe` on Windows, where you can also take `.local\bin` out of your PATH), `~/.config/leptos-code`, `~/.local/share/leptos-code`, `~/.local/state/leptos-code` and `~/.cache/leptos-code`. Your sessions are in the second one.

## Your own API key

No Leptos account is needed for this. `/login` takes a key for Anthropic, OpenAI, Google, OpenRouter, Mistral, SpaceXSI (Grok), DeepSeek, Groq, Cerebras, Together AI, Fireworks AI, Moonshot AI, Z.AI, MiniMax, Alibaba, Hugging Face and Ollama Cloud. That provider bills you for what you use, also for the checks of auto mode and the helpers of ultracode.

The key is checked with the provider and kept in `~/.local/share/leptos-code/opencode.db`, which only you can read. It goes to the address of that provider that is built in; no settings can change it. Keys in environment variables, like `ANTHROPIC_API_KEY`, aren't used. `/logout` removes a key. Which models there are is built in, so new ones come with an update.

Everything works with it except `/rc`, which needs the website of a Leptos.

## What is different from OpenCode

- **`/login` and `/logout` take the place of `/connect`**: your Leptos, or your own API key for one of a short list of providers. For a Leptos, the list of models, their reasoning levels and whether they see pictures come from your server.
- **No web interface**, no pairing, no desktop app.
- **No contact with OpenCode's services**: no online model catalog, updater, console, ads for plans or crash reports.
- Its own name, logo, theme, folders (`~/.config/leptos-code`, `~/.local/share/leptos-code`) and port, so it can live next to OpenCode.

## What was added

- **Auto mode** (`/auto`, or `leptos run --auto`): a check by a model decides what can go ahead, so you are asked much less. It still asks for what is hard to undo, leaves your computer or touches secrets. `/auto model` picks the model that checks.
- **It asks better in Build.** Looking around in the project is free. Changing files, running programs and files that may hold passwords or keys are asked about. On Linux, commands as administrator ask every time and open the password window of your system (with `pkexec`); elsewhere they are turned down.
- **Trust.** The settings of a folder (`opencode.json`, `.opencode`) can start programs. They are left out until you said that you trust the folder; `/trust` asks again. They can make the rules for permission stricter, never looser.
- **`/rc`** puts the session on the website of your Leptos, under Code: read along, send messages and answer questions from any device. The website can stop auto mode and never start it.
- **Ultracode** (`/ultracode`, or the word in a message): more thinking, helpers side by side, and two helpers that check the changes before it is done.
- **Going on.** Close the terminal or restart the computer while it works: it goes on when you open Leptos Code again, with that tab in front.
- **Documents**: the text in Word, Excel, PowerPoint, OpenDocument and PDF files (PDF needs `pdftotext`).
- **Plugins for Claude Code and Cursor** (`/plugin`): their skills, commands, helpers and MCP servers. Hooks never run, and MCP servers start only after you turned them on.
- Known keys and passwords are taken out of what commands print before a model sees it.

## On Windows

- Commands run in PowerShell 7, else in Windows PowerShell 5.1. When `SHELL` is the path of Git Bash's `bash.exe`, they run there.
- **You are asked about every command**, in Build and in auto mode: the rules that let some go by themselves are for bash. "Allow always" covers only commands of plain words, without `$`, quotes, `*`, `|` or `\`, and doesn't count in auto mode.
- Files on another computer (`\\server\share`) aren't opened, because Windows signs in to that computer to do so. A command that names one is asked about first.
- Commands as administrator are turned down: do those yourself, in a terminal that you opened as administrator.
- A `git.exe` or `pwsh.exe` that lies in the project itself is never the one that is started.
- The program isn't signed, so Windows or a virus scanner may warn about it.

## Settings

Configuration works as in OpenCode, with your own settings in `~/.config/leptos-code/opencode.json`. Providers in it are left out; `model` picks the model that new sessions start with.

It does use the internet for what you ask it to do (web pages, web search after it has asked you once, MCP servers, plugins), and downloads the highlighter of some languages from GitHub the first time it shows them.

## Work on it

You need [Bun](https://bun.sh) 1.4.4 or newer.

```bash
bun install
packages/cli/bin/leptos                # runs from the source
bun turbo typecheck
cd packages/leptos && bun test
```

To build the program for this computer, in `packages/cli/dist`:

```bash
bun run --cwd packages/cli build --single --skip-install
```

The build downloads ripgrep, which searches in files, to put it in the program. With `--skip-ripgrep` it uses the `rg` of your computer.

A release: raise the version in `packages/leptos/package.json`, commit, and push a tag with that version, like `v0.1.0`. Without a program for every system that the installers can ask for, no release is made. Starting the workflow by hand does all of it but the release.

`install.sh` and `install.ps1` on leptos.nl are the ones on `main`: a change to them is live when it is pushed.

`git diff upstream main` shows everything that was changed. To take over a new OpenCode version, commit it on the `upstream` branch and merge that into `main`.

## Licence

MIT, see [LICENSE](LICENSE). Copyright of OpenCode's code stays with its authors.
