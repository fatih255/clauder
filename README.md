# AgentSeat

Use several Claude Code and Codex accounts on one machine without logging out of your own.

![Choosing between Claude Code and Codex](docs/providers.png)

Run `agentseat`, pick **Claude Code** or **Codex**, then an account. Each account runs in its
own process, so two accounts can work side by side in two terminals.

- **Claude Code** accounts are tokens from `claude setup-token`. AgentSeat hands the token only
  to the `claude` process it starts, so your normal login stays as it is.
- **Codex** accounts are profiles, each with its own `CODEX_HOME` folder, signed in through the
  normal `codex login` browser flow. Their logins and conversations stay apart.

AgentSeat used to be called **clauder**. The `clauder` command still works; see
[Moving from clauder](#moving-from-clauder).

## Install

You need Node.js 18 or newer, plus [Claude Code](https://code.claude.com/docs/en/setup) and/or
[Codex](https://learn.chatgpt.com/docs/cli). It runs on Windows, macOS and Linux.

```sh
npm install -g github:fatih-inci/agentseat
```

Run it again to update. `npm uninstall -g agentseat` removes it.

## Use

```sh
agentseat                          # menu: Claude Code or Codex, then an account

agentseat claude add alice         # paste alice's token from `claude setup-token`
agentseat claude alice             # start Claude Code as alice
agentseat claude alice -r          # pick a conversation to continue as alice

agentseat codex add work           # sign in to another ChatGPT account in the browser
agentseat codex work               # start Codex as work
agentseat codex work resume --last

agentseat claude list              # accounts and whether they are signed in
```

`me` is your normal login. Everything after the account name goes to `claude` or `codex`
unchanged.

![Choosing an account, then a conversation](docs/menu.gif)

Both assistants work the same way in the menu. Pick an account and you get:

![An account screen](docs/account.png)

- **New conversation** and **Continue a conversation**. Continue opens a list like Claude Code's
  own resume screen: this folder's conversations first, then other folders', with a search box.
- **Permissions**: Normal, or skip permissions (below).
- **Rename** and **Remove** (not for `me`).
- **Sign out** / **Sign in** for Codex profiles. Signing out takes you back to the account list.

Keys: ↑ ↓ to move, Enter to choose, Esc to go back, `a` to add an account and `b` to switch
skip permissions on the account list.

## Claude Code and Codex differences

**Conversations.** Claude Code keeps every account's conversations in one place, so you can
continue any conversation as any account, for example when one account hits its usage limit.
A conversation running in the background (`claude --bg`) is stopped first; one open in another
terminal has to be closed there. Codex keeps each profile's conversations in that profile's
folder, so the list shows only that profile's own.

![Opening a Codex profile and continuing one of its conversations](docs/codex.gif)

**Background sessions.** `claude --bg` runs under the login saved on your machine and ignores
the token, so AgentSeat refuses `--bg` for token accounts while a login is saved.

**Removing.** Removing a Claude Code account deletes only its saved token. Removing a Codex
profile asks whether to keep its folder or sign out and delete it with all of its
conversations (`--keep-data` / `--delete-data` in scripts).

## Permissions

Each account is **Normal** (the default) or **Skip permissions**:

| | Flag AgentSeat adds | What it turns off |
|---|---|---|
| Claude Code | `--dangerously-skip-permissions` | permission prompts |
| Codex | `--dangerously-bypass-approvals-and-sandbox` | approval prompts and the sandbox |

```sh
agentseat codex permissions work skip
agentseat claude permissions            # checklist of all Claude Code accounts
```

A permission option you type yourself (`--permission-mode`, `-a`, `-s`, `--full-auto`) wins.
The flag never goes on login, logout, status or `--help`. An organization policy that forbids
these modes still applies.

## All commands

```sh
agentseat <claude|codex>                    # account menu
agentseat <provider> <name> [args]          # start as <name>
agentseat <provider> add [name]
agentseat <provider> list
agentseat <provider> permissions [<name> [normal|skip]]
agentseat <provider> rename <old> <new>
agentseat <provider> remove <name>
agentseat <provider> help
agentseat --help | --version
```

AgentSeat exits with the assistant's own exit code, and says so clearly when `claude` or
`codex` is not installed.

## Moving from clauder

```sh
npm uninstall -g clauder
npm install -g github:fatih-inci/agentseat
```

Your accounts and their bypass settings are read from `~/.clauder` (or `CLAUDER_HOME`) as they
are. `clauder` still runs, as `agentseat claude`.

## Where things are kept

`accounts.json` and the Codex profile folders live in `AGENTSEAT_HOME`, else `CLAUDER_HOME`,
else `~/.clauder` if it exists, else `~/.agentseat`. Claude Code tokens are stored there in
plain text and each Codex folder holds a login, so don't share or commit them. On macOS and
Linux only you can read them.

Only use tokens and accounts you have permission to use: everything you do with a token counts
against its owner's limits.

## Development

```sh
npm test                  # runs both commands against stand-in claude and codex programs
sh docs/demo/record.sh    # re-records the README pictures with VHS in Docker
```

---

Made by [Fatih İnci](https://fatihinci.com).
