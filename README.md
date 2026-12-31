# mt3: unofficial fork of T3 Code

> [!CAUTION]
> **Unofficial. This is not T3 Code by T3 Tools.** It is a personal fork. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.
>
> The official project is [pingdotgg/t3code](https://github.com/pingdotgg/t3code), with its website [t3.codes](https://t3.codes). Go there for the official apps, documentation and support.

T3 Code is an open-source app by T3 Tools for working with coding agents such as Claude Code and Codex on your own computers. mt3 takes each stable T3 Code release and adds what its owner uses every day: mainly a window that works like VS Code, and sessions, settings and workspaces that are the same on several computers.

Most of what you find here is the work of the T3 Code team and its contributors. Both versions are maintained, and neither replaces the other: use the one that fits how you work.

## What this fork adds

Compared with official T3 Code 0.1.18.

| Area                      | In this fork                                                                                                                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layout**                | A second, VS Code-like layout: chats, files, diffs, terminals and browser pages are tabs that you split, drag and move to windows of their own. T3 Code's own layout, **Native**, is still there and is the default. |
| **Reading**               | Wide chats can show messages in several columns. LaTeX algorithms are drawn. Words marked in a PDF can point to their line in the LaTeX source beside it.                                                            |
| **Session list**          | What waits for you is on top. Projects, unsent drafts and pinned sessions have sections, and a session that waits too long can turn red.                                                                             |
| **Workspaces**            | Projects and sessions you group get a window, a color and a list of their own.                                                                                                                                       |
| **Several computers**     | Confirm which machines are yours, and they share settings, shortcuts, workspaces and unsent text. Set the update of all of them off from one window. Open folders and terminals of another machine.                  |
| **Questions from agents** | A card with pages, notes per option, pictures and a window of its own. Your half-written message is kept beside it.                                                                                                  |
| **Updates**               | Agents keep a page per topic of a session, with figures. The list says which are new or changed, and a page marks what changed in it.                                                                                |
| **Messages**              | Drafts, sending at a set time, sending queued messages together, tables, and formatting buttons in the message box.                                                                                                  |
| **Tray icon**             | Shows what waits, by workspace.                                                                                                                                                                                      |
| **Settings**              | A window of its own, with search, and with a value of its own for a project or a computer where you want one.                                                                                                        |

Every single change, one line each: [What mt3 adds to T3 Code and changes in it](docs/user/mt3-changes.md).

Most of this belongs to the VS Code-like layout. Switch it on in **Settings → Advanced → Experiments → Layout**.

## What it looks like

The projects and sessions in these pictures are made up. They show the VS Code-like layout with a gray color theme.

**A session beside a page its agent keeps.** The agent hands over numbers, and the app draws the figures.

![A session with a list of three pieces of work, and beside it a page with a line chart](.github/readme/updates.webp)

**A question from an agent.** It stays on top of the session list until you answer.

![A yellow question card with a table, two answers and a box for a comment](.github/readme/question.webp)

**Formulas and LaTeX algorithms are drawn in the chat.** Algorithms have a switch in the settings.

![An answer with a formula and an algorithm as a paper prints it](.github/readme/algorithm.webp)

## What is different in other ways

|               | This fork                                             | Official T3 Code                                                                                                                                                                  |
| ------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who it is for | One person's way of working, shared as it is          | Everyone                                                                                                                                                                          |
| Releases      | Stable only, `X.Y.Z-rev.N` on top of official `X.Y.Z` | Stable and nightly                                                                                                                                                                |
| Desktop apps  | Windows and Linux (AppImage)                          | macOS, Windows and Linux, also through package managers                                                                                                                           |
| Phone apps    | None of its own; the official apps connect to it      | iOS and Android                                                                                                                                                                   |
| Language      | English                                               | Several                                                                                                                                                                           |
| Usage data    | Off until you turn it on                              | [Has its own default and settings](https://github.com/pingdotgg/t3code/blob/main/docs/user/telemetry.md)                                                                          |
| Help          | None promised. It is shared as it is                  | [Docs](https://github.com/pingdotgg/t3code/blob/main/docs/README.md), [Discord](https://discord.gg/jn4EGJjrvv) and [discussions](https://github.com/pingdotgg/t3code/discussions) |

## Install

1. Back up the folder `.t3` in your home folder if you already use T3 Code. Both versions keep their data there, and a newer version changes the database. Use only one of the two on a computer.
2. Download from [this fork's releases](https://github.com/busFred/mt3/releases/latest): the `.exe` for Windows, the `.AppImage` for Linux, or a `t3-…` archive for a computer without a screen. `SHA256SUMS` lists the checksums.
3. Install and sign in to at least one agent, for example [Claude Code](https://claude.com/product/claude-code) or [Codex](https://developers.openai.com/codex/cli). [Provider setup](./docs/user/install.md#providers) has the steps for each one.

The commands on t3.codes and in package managers install the official version, not this one. The desktop app and `t3 update` of this fork take their updates from this repository.

## In VS Code

[T3 VSCode](https://github.com/busFred/t3-vscode) is a VS Code extension by the same author, and also unofficial. It works with official T3 Code. **It does not need this fork:** what was made for the fork stays off until you turn on **Fork Features** in its settings.

## Documentation

The [docs](./docs/README.md) folder describes this fork. They call the app T3 Code, also where the fork's app says mt3. Most pages come from the official documentation and hold for both; some still link to the official site and downloads.

- [Session list, windows and workspaces](./docs/user/appearance.md)
- [Message box](./docs/user/composer.md)
- [Several machines](./docs/user/remote-access.md)
- [Development](./docs/operations/00_development.md)

## Problems and ideas

- Something is wrong in this fork: please do not report it to the T3 Code team. Check first whether official T3 Code does the same.
- Something is wrong in official T3 Code too, or you have an idea for everyone: go to the [official project](https://github.com/pingdotgg/t3code/blob/main/CONTRIBUTING.md).

## License and trademarks

The source code is under the [MIT License](./LICENSE). T3 Code, T3 Connect, T3 Tools and the T3 logos are marks of T3 Tools, Inc.; the license does not cover them. This fork names them only to say what it is based on. See [TRADEMARK.md](./TRADEMARK.md), which also applies to anyone who builds on this fork.
