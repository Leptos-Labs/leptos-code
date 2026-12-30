# Leptos Code

A coding agent in your terminal that uses the models of your own [Leptos](https://github.com/Leptos-Labs/leptos) server.

It is a fork of [OpenCode](https://github.com/anomalyco/opencode) 2.7.0 (MIT). It isn't made by the OpenCode team and has no ties to them; for problems with Leptos Code, use the issues of this repository.

## Start

You need [Bun](https://bun.sh) 1.4.4 or newer.

```bash
bun install
ln -s "$PWD/packages/cli/bin/leptos-code" ~/.local/bin/leptos-code
leptos-code login leptos.example.com   # shows a code to type on your Leptos website
leptos-code                            # in the folder of your project
```

If you already signed in with `leptos login`, that is enough: both use `~/.config/leptos/config`.

To make one program that runs without Bun, for this computer:

```bash
bun run --cwd packages/cli build --single --skip-install
packages/cli/dist/cli-linux-x64/bin/leptos-code
```

## What is different from OpenCode

- **Your Leptos is the only provider.** `/login` and `/logout` take the place of `/connect`. The list of models, their reasoning levels and whether they see pictures come from your server.
- **No web interface**, no pairing, no desktop app.
- **No contact with OpenCode's services**: no model catalog, updater, console, ads for plans or crash reports.
- Its own name, logo, theme, folders (`~/.config/leptos-code`, `~/.local/share/leptos-code`) and port, so it can live next to OpenCode.
<!-- features -->

Configuration works as in OpenCode: `opencode.json` and `.opencode/` in a project are read, except for providers.

It does use the internet for what you ask it to do (web pages, web search after it has asked you once, MCP servers, plugins), and downloads the highlighter of some languages from GitHub the first time it shows them.

## Work on it

```bash
bun turbo typecheck
cd packages/leptos && bun test
```

`git diff upstream main` shows everything that was changed. To take over a new OpenCode version, commit it on the `upstream` branch and merge that into `main`.

## Licence

MIT, see [LICENSE](LICENSE). Copyright of OpenCode's code stays with its authors.
