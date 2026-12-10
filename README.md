# AgentSeat

Use several Claude Code and Codex accounts on one machine without logging out of your own.

![Choosing between Claude Code and Codex](docs/providers.png)

Run `agentseat`, choose **Claude Code** or **Codex**, then the account. After that you can
start a new conversation, continue an earlier one, or change the account's settings. Each
account runs in its own process, so two accounts can work side by side in two terminals.

- **Claude Code** accounts are tokens made with `claude setup-token`. The token goes only to the
  `claude` process AgentSeat starts, through `CLAUDE_CODE_OAUTH_TOKEN`, so your normal login
  stays as it is.
- **Codex** accounts are separate Codex profiles. Each one has its own `CODEX_HOME` folder and
  signs in through the official `codex login` browser flow, so its login, settings and
  conversations stay apart from your normal Codex and from each other.

AgentSeat is plain Node.js with no dependencies. It runs on Windows, macOS and Linux.

AgentSeat used to be called **clauder**. The `clauder` command is still installed and works as
before; see [Moving from clauder](#moving-from-clauder).

## Install

You need Node.js 18 or newer, and the CLI of each provider you want to use:
[Claude Code](https://code.claude.com/docs/en/setup) (`claude --version` should work) and
[Codex](https://learn.chatgpt.com/docs/cli) (`codex --version`).

```sh
npm install -g github:fatih255/agentseat
```

This copies AgentSeat from GitHub and puts two commands on your PATH: `agentseat`, and
`clauder` for older scripts. Run the same command again to update, and
`npm uninstall -g agentseat` to remove it.

If you are changing the code, clone the repo and run `npm link` in it instead. The commands then
run your copy directly, so they break if you move or delete that folder.

## Quick start

The commands are the same on macOS (zsh or bash) and Windows (PowerShell or Command Prompt).

```sh
agentseat                              # choose Claude Code or Codex, then an account

agentseat claude add alice             # paste alice's token from `claude setup-token`
agentseat claude alice                 # start Claude Code as alice
agentseat claude alice -c              # continue alice's last conversation in this folder

agentseat codex add work               # sign in to a ChatGPT account in your browser
agentseat codex work                   # start Codex as work
agentseat codex work resume --last     # continue work's last Codex conversation
```

Everything after the account name goes to `claude` or `codex` unchanged, as separate arguments.
Quotes, spaces and non-English text arrive exactly as you typed them:

```powershell
# Windows PowerShell
agentseat codex work "fix the 'ünïcode' test in C:\src\my app"
```

```sh
# macOS
agentseat claude alice -p "summarise the changes in ~/Projects/my app"
```

`me` is always there and means your normal login: `agentseat claude me`, `agentseat codex me`.

## The menu

![Choosing an account, then a conversation](docs/menu.gif)

1. **Which assistant?** Claude Code or Codex, with how many accounts each has.
2. **Which account?** Your own login (`me`), your accounts, and **+ Add an account**.
3. **The account:** start a new conversation, continue one, or change its settings:
   permissions, rename and remove.

![An account screen](docs/account.png)

| Key | Action |
|---|---|
| ↑ ↓ or j k | move (wraps around) |
| 1 to 9 | jump to that row |
| Enter | choose |
| a | add an account (on the account list) |
| b | switch skip permissions on or off for the highlighted account (on the account list) |
| Esc or q | go back one screen, or quit from the first |
| Ctrl+C | quit |

Without a terminal (in a script, or with piped input), `agentseat` prints its help instead of
a menu, and the commands below run without asking anything they don't need.

## Claude Code accounts

### Add a token

The account owner runs `claude setup-token` on their own machine and sends you the
`sk-ant-oat01-...` value. Add it under a name you will remember:

```sh
agentseat claude add alice
```

![Adding a token](docs/add.gif)

The token is masked while you type. The note is optional and shows up in the menu and in
`agentseat claude list`. Adding a name that already exists asks before replacing its token.
AgentSeat never checks a token itself. If one has expired or been revoked, Claude Code shows the
login error when it starts; get a fresh token and add it again.

![agentseat claude list](docs/list.png)

`agentseat claude list` runs `claude auth status` once per account. A token login shows only a
green check. Your own login also shows its email, organization and plan.

### Continue a conversation as another account

Claude Code keeps every account's conversations in the same place, so a conversation is not
tied to an account. If one account hits its usage limit, carry on the same conversation, with
all of its history, as another account. From then on the usage counts against that one.

**Continue a conversation** on the account screen, or `agentseat claude alice -r`, lists your
conversations: first those of the folder you are in, then those of other folders, newest first.
Type to search by title, project folder or git branch.

![Continuing alice's background conversation as bob](docs/resume.gif)

A conversation still running somewhere else keeps the account it was started with, and
`claude` refuses to open it a second time:

- **Running in the background** (`claude --bg`): marked `bg`. Picking it runs `claude stop` on
  it first, then opens it as the account you chose.
- **Open in another terminal**: marked in red. AgentSeat will not take it over; close it there
  first.

`agentseat claude alice --resume <id>` and `agentseat claude alice -c` do the same check and ask
before they stop a background copy.

**Background sessions use your own login.** Claude Code runs `claude --bg` sessions in a
background service that uses the login saved on your machine and ignores the token AgentSeat
passes. So `agentseat claude alice --bg` would run on your account, not alice's. AgentSeat
refuses it when a login is saved and tells you to start the session in the foreground.

## Codex accounts

```sh
agentseat codex add work
agentseat codex add personal
agentseat codex list
```

![Adding and starting a Codex profile](docs/codex.gif)

![agentseat codex list](docs/codex-list.png)

`add` makes a folder for the profile and runs `codex login` with `CODEX_HOME` pointing at it,
so the usual browser sign-in opens. Add `--device-auth` (`agentseat codex add work --device-auth`)
on a machine without a browser. Codex keeps and refreshes the login itself; AgentSeat never reads
or shows it. `list` asks `codex login status` for each profile.

Each profile's folder holds its own login, settings and conversations. Codex conversations
therefore stay with the profile they were made in: **Continue a conversation** runs
`codex resume` for that profile, which lists only that profile's conversations, and
**Continue the last one** runs `codex resume --last`. AgentSeat does not move conversations
between Codex profiles, or between Codex and Claude Code.

| Command | What it runs |
|---|---|
| `agentseat codex work` | `codex` with `CODEX_HOME` set to work's folder |
| `agentseat codex work resume` | `codex resume` (Codex's own picker, work's conversations) |
| `agentseat codex work logout` | `codex logout` for work only |
| `agentseat codex add work` | `codex login` again, to sign work back in |
| `agentseat codex me ...` | `codex` with your normal setup (`~/.codex` or your `CODEX_HOME`) |

For a named profile AgentSeat also clears `OPENAI_API_KEY`, `CODEX_API_KEY` and similar
variables from that process, so a key in your shell cannot slip into the wrong profile.

**Renaming** a profile changes only the name you type. Its folder, and so its login, stays
where it is.

**Removing** a profile shows the folder and asks what to do with it:

- **Keep the folder**: forget the name; the login and conversations stay on disk.
- **Sign out and delete the folder**: runs `codex logout`, then deletes the folder with its
  login, settings and every conversation in it, after a second confirmation.

In a script, choose with `agentseat codex remove work --keep-data` or `--delete-data`.

## Permissions

Each account, of either provider, has a permissions setting: **Normal** (the default for new
accounts) or **Skip permissions**. Change it on the account screen under **Permissions**, with
`b` on the account list, or from the command line:

```sh
agentseat claude permissions alice skip
agentseat codex permissions work normal
agentseat codex permissions work        # flip it
agentseat claude permissions            # checklist of all Claude accounts
```

![Choosing which accounts skip permissions](docs/permissions.gif)

What skipping turns off depends on the provider, and the menu and the launch line both say so:

| Provider | Flag AgentSeat adds | What it turns off |
|---|---|---|
| Claude Code | `--dangerously-skip-permissions` | all permission prompts: Claude runs tools, commands and file edits without asking |
| Codex | `--dangerously-bypass-approvals-and-sandbox` | approval prompts **and** the sandbox: commands run without asking, with full access to your machine |

```
> codex (work)  ⚠ skip permissions: no approval prompts, no sandbox  (--dangerously-bypass-approvals-and-sandbox)
```

- A choice on the command line wins. With Claude, `--permission-mode` (for example
  `agentseat claude alice --permission-mode plan`) keeps the flag off for that run. With Codex,
  `-a`/`--ask-for-approval`, `-s`/`--sandbox`, `--full-auto` or a `-c approval_policy=...` or
  `-c sandbox_mode=...` setting does.
- The flag goes only on sessions. With Codex it goes after `resume`, `fork` and `exec`, where
  `codex <subcommand> --help` lists it (`codex resume --dangerously-bypass-approvals-and-sandbox --last`).
  It is never added to login, logout, status, `mcp` or other management commands, nor to
  `--help` and `--version`.
- An organization or workspace policy can forbid these modes, and then the provider refuses to
  start with them. AgentSeat does not work around that.

Accounts you used with clauder keep the bypass setting they had.

## All commands

```sh
agentseat                                   # menu: provider, then account
agentseat <claude|codex>                    # menu: account of that provider
agentseat <provider> <name> [args]          # start as <name>, [args] passed through
agentseat <provider> me [args]              # start with your normal login
agentseat <provider> add [name]             # add an account
agentseat <provider> list                   # accounts and their login status
agentseat <provider> permissions [<name> [normal|skip]]
agentseat <provider> rename <old> <new>
agentseat <provider> remove <name>
agentseat <provider> help                   # provider details
agentseat claude path                       # where accounts.json lives
agentseat --help | --version
```

`list`, `remove` and `rename` also answer to `ls`, `rm` and `mv`. `bypass` still works as another
name for `permissions`.

If the provider's CLI is not installed, AgentSeat says so and stops. Otherwise it exits with
the provider's own exit code, so scripts can check it.

## Moving from clauder

Install AgentSeat and remove the old package:

```sh
npm uninstall -g clauder
npm install -g github:fatih255/agentseat
```

Nothing else needs to change:

- Your accounts stay where they are. AgentSeat reads `~/.clauder/accounts.json` (or the folder in
  `CLAUDER_HOME`) and Codex profiles under `~/.clauder/codex`, and keeps each account's bypass
  setting.
- The `clauder` command is installed too and does what it did: `clauder` is
  `agentseat claude`, and `clauder codex` is `agentseat codex`.

| clauder | AgentSeat |
|---|---|
| `clauder` | `agentseat claude` (or `agentseat` and pick Claude Code) |
| `clauder alice -c` | `agentseat claude alice -c` |
| `clauder add alice` | `agentseat claude add alice` |
| `clauder bypass alice on` | `agentseat claude permissions alice skip` |
| `clauder codex work` | `agentseat codex work` |

The GitHub repository is `fatih255/agentseat`. If you cloned it under its old name, point your
clone at the new one with `git remote set-url origin https://github.com/fatih255/agentseat.git`.

## Where things are kept

AgentSeat keeps one file, `accounts.json`, and the Codex profile folders next to it, in:

1. `AGENTSEAT_HOME`, if set; else
2. `CLAUDER_HOME`, if set; else
3. `~/.clauder`, if it exists (an earlier clauder install); else
4. `~/.agentseat`.

`agentseat claude path` prints the file. It is plain JSON:

```json
{
  "accounts": {
    "alice": { "token": "sk-ant-oat01-...", "addedAt": "2026-11-26T10:00:00.000Z", "note": "work", "bypass": true }
  },
  "me": { "bypass": true },
  "codex": {
    "profiles": { "work": { "dir": "profile-work", "addedAt": "2026-12-10T09:00:00.000Z" } }
  }
}
```

Claude tokens are stored in plain text, and Codex profile folders hold that profile's login.
On macOS and Linux the file gets mode `600` and the folders `700`. Don't share them or copy them
into a repo; `.gitignore` excludes `accounts.json` in case it ends up here anyway.

## Windows and macOS notes

- **Windows:** AgentSeat starts `claude.exe` or `codex.exe` from your PATH. For an npm install it
  reads the `.cmd` file npm made and starts the program it points to directly, so arguments
  never pass through `cmd.exe` and its quoting rules.
- **macOS and Linux:** AgentSeat starts `claude` and `codex` from your PATH, however they were
  installed (native installer, Homebrew or npm).
- Colors turn off when the output is not a terminal or when `NO_COLOR` is set. `FORCE_COLOR=1`
  turns them back on.

## Development

```sh
npm test
```

The tests run both commands against stand-in `claude` and `codex` programs in throwaway folders.
They cover choosing the provider, keeping accounts apart, the old `clauder` commands, continuing
conversations, the permission flags, and passing arguments through unchanged.

The pictures in this README are recorded with [VHS](https://github.com/charmbracelet/vhs) inside
Docker, against the stand-ins in `docs/demo/stand-ins`, so no real account, token or login is
used or shown. To record them again after a UI change, run from the repo root:

```sh
sh docs/demo/record.sh
```

## Before you use someone else's token

A Claude token gives full use of its owner's subscription, and everything you do with it counts
against their limits. Only use tokens and accounts you have permission to use.
