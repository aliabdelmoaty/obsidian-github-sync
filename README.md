# GitHub Sync — Obsidian Plugin

Sync your Obsidian vault with a GitHub repository using native `git` commands.  
Full sync (pull → commit → push), auto-sync on a timer, sync on file save, conflict detection, and more — all from inside Obsidian.

---

## Table of Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Building from Source](#building-from-source)
- [Configuration](#configuration)
- [Commands](#commands)
- [Status Bar](#status-bar)
- [Auto-Sync](#auto-sync)
- [Conflict Resolution](#conflict-resolution)
- [Token Security](#token-security)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License](#license)

---

## Features

| Feature | Details |
|---|---|
| **Full Sync** | Pull → Stage all → Commit → Push in one command |
| **Pull** | Fetch and merge the latest remote changes |
| **Push** | Stage, commit with a configurable message, and push |
| **Auto-Sync** | Configurable interval (1–120 min) for hands-free syncing |
| **Sync on Startup** | Automatically pull when Obsidian opens |
| **Sync on File Save** | Auto-commit after every save (debounced 30 s) |
| **Conflict Detection** | Clear modal listing every conflicted file with resolution steps |
| **Status Bar** | Live sync state and "X min ago" timestamp — click to trigger a sync |
| **Git Log & Status** | View `git log` and `git status` output directly in Obsidian |
| **Token Auth** | PAT injected into the remote URL in memory only — never on disk |
| **Initialize Repo** | `git init` + set remote origin right from the settings panel |
| **.gitignore Helper** | Write ignore patterns to `.gitignore` without leaving Obsidian |

---

## Requirements

- **Obsidian** 1.0.0 or later (desktop only)
- **Git** installed and available on your system `PATH`  
  - macOS / Linux: usually pre-installed; verify with `git --version`  
  - Windows: [Git for Windows](https://gitforwindows.org/)
- A **GitHub account** with a repository created for your vault
- A **Personal Access Token** (PAT) with the `repo` scope  
  → [Generate a token](https://github.com/settings/tokens/new?scopes=repo&description=Obsidian+GitHub+Sync)

---

## Installation

### Via Community Plugins (recommended)

1. Open Obsidian → **Settings** → **Community Plugins** → **Browse**
2. Search for **GitHub Sync** and click **Install**
3. Click **Enable**
4. Proceed to [Configuration](#configuration)

### Manual Installation

1. Download the latest release assets from the [Releases](../../releases) page:
   - `main.js`
   - `manifest.json`
2. Create the plugin directory inside your vault:
   ```
   <your-vault>/.obsidian/plugins/obsidian-github-sync/
   ```
3. Copy the two downloaded files into that directory
4. Restart Obsidian (or reload plugins via Settings → Community Plugins → reload icon)
5. Enable **GitHub Sync** in the Community Plugins list

---

## Building from Source

Use this method when you want to run the very latest code or contribute changes.

### 1. Clone into the plugin directory

```
cd /path/to/your-vault/.obsidian/plugins/
git clone https://github.com/yourname/obsidian-github-sync
cd obsidian-github-sync
```

### 2. Install dependencies

```
npm install
```

### 3. Build

**Production build** (minified, no source maps):

```
npm run build
```

**Development / watch mode** (rebuilds on every file change):

```
npm run dev
```

### 4. Enable in Obsidian

- Open **Settings** → **Community Plugins**
- Toggle on **GitHub Sync**

> **Tip:** In watch mode you can reload the plugin without restarting Obsidian by  
> running the "Reload app without saving" command (`Ctrl/Cmd + R`) or by  
> disabling and re-enabling the plugin in settings.

---

## Configuration

Open **Settings** → **GitHub Sync** to configure the plugin.

### Repository

| Field | Description |
|---|---|
| **GitHub Repository URL** | Full HTTPS URL of your repository, e.g. `https://github.com/username/my-vault` |
| **Personal Access Token** | PAT with `repo` scope. Input is masked like a password field. |
| **Branch** | Remote branch to sync with (default: `main`) |

#### Initialize Repo

Click **Initialize Repo** if your vault is not yet a git repository.  
This runs `git init` and sets `origin` to the URL above.  
It is safe to run even if the repo is already initialised — the remote URL will be updated instead.

#### Test Connection

Click **Test Connection** to run `git remote -v` and verify the remote is wired up correctly.  
Any embedded token is stripped from the displayed output.

---

### Commit

| Field | Description |
|---|---|
| **Commit message template** | The message used for every auto-generated commit. `{{date}}` is replaced with the current ISO 8601 timestamp (e.g. `2024-06-15T14:32:00.000Z`). Default: `vault sync: {{date}}` |
| **Pull before push** | Always pull before pushing (recommended — prevents rejected pushes). Default: `on` |

---

### Automatic Sync

| Field | Default | Description |
|---|---|---|
| **Enable auto-sync** | `off` | Run a full sync on a fixed interval |
| **Auto-sync interval** | `10 min` | How often to auto-sync (1–120 minutes, draggable slider) |
| **Sync on startup** | `off` | Pull from remote 3 seconds after Obsidian loads |
| **Sync on file change** | `off` | Stage → commit → push 30 seconds after any file is saved |

---

### Interface

| Field | Default | Description |
|---|---|---|
| **Show status bar** | `on` | Display sync state in the bottom-right status bar |

---

### .gitignore Patterns

Enter newline-separated glob patterns you want Git to ignore.  
Click **Write .gitignore** to append any new patterns to the vault's `.gitignore` file immediately.

Defaults:
```
.obsidian/workspace
.obsidian/workspace.json
.obsidian/cache
```

> These prevent Obsidian's internal workspace state files from being committed, which avoids noisy diffs and cross-device conflicts.

---

## Commands

All commands are available in the **Command Palette** (`Ctrl/Cmd + P`).  
Every command name is prefixed with `GitHub Sync:` to make them easy to find.

| Command | Description |
|---|---|
| **GitHub Sync: Pull** | Pull the latest commits from the remote branch |
| **GitHub Sync: Push** | Stage all changes → commit → push to remote |
| **GitHub Sync: Full Sync** | Pull → stage → commit → push in sequence |
| **GitHub Sync: Show Status** | Open a modal with the output of `git status` |
| **GitHub Sync: Show Log** | Open a modal with the last 20 commits (`git log --oneline -20`) |

You can assign custom hotkeys to any of these commands via **Settings → Hotkeys**.

---

## Status Bar

When **Show status bar** is enabled, a small indicator appears in the bottom-right corner of the Obsidian window.

| State | Icon | Label |
|---|---|---|
| Never synced | `↕` | `Never synced` |
| Syncing | `↻` (spinning) | `Syncing…` |
| Success | `↕` | `Synced: 3 min ago` |
| Failed | `✕` (red) | `Sync failed` |

**Click the status bar item at any time to trigger a Full Sync.**

The relative time label (e.g. "3 min ago") refreshes every 30 seconds automatically.

---

## Auto-Sync

When **Enable auto-sync** is turned on, the plugin runs a **Full Sync** on every tick of the configured interval.

- The interval is restarted immediately whenever you change the **Auto-sync interval** slider or toggle the switch, so there is no need to restart Obsidian.
- If a sync is already in progress when the timer fires, that tick is skipped and a notice is shown.

### Sync on File Save

When **Sync on file change** is enabled:

1. Every time any file in the vault is saved (the `modify` event), a 30-second debounce timer starts.
2. If another save happens within those 30 seconds, the timer resets.
3. After 30 seconds of inactivity, the plugin runs **Stage → Commit → Push**.

This groups rapid edits (e.g. writing a long note) into a single commit instead of flooding GitHub with hundreds of tiny commits.

---

## Conflict Resolution

If a `git pull` results in a merge conflict, the plugin immediately opens the **Merge Conflict** modal instead of silently failing.

The modal:
- Lists every conflicted file
- Explains the conflict marker format (`<<<<<<<`, `=======`, `>>>>>>>`)
- Provides step-by-step resolution instructions
- Includes a **Copy file list** button so you can paste the paths elsewhere

### Resolution Steps

1. Open each conflicted file in the modal's list
2. Find the conflict markers and decide which changes to keep:
   ```
   <<<<<<< HEAD
   Your local changes
   =======
   Incoming remote changes
   >>>>>>> origin/main
   ```
3. Delete the markers and keep only the content you want
4. Save each file
5. Run **GitHub Sync: Push** from the Command Palette

---

## Token Security

- Your Personal Access Token is stored in Obsidian's `data.json` file (inside `.obsidian/plugins/obsidian-github-sync/`) — the same place all plugin settings are kept.
- The token is **injected into the remote URL in memory only** at the moment a push or pull command runs (`https://<token>@github.com/...`). It is never written to `.git/config` or any other file on disk.
- The token is **never logged** to the console or displayed in any notice.
- The "Test Connection" output strips any embedded token before showing it in a notice.

> **Recommendation:** Add `.obsidian/plugins/obsidian-github-sync/data.json` to your vault's `.gitignore` if you are pushing `.obsidian/` to a shared or public repository.

---

## Troubleshooting

### "This vault is not a git repository"

The vault directory has not been initialised with Git.  
**Fix:** Open plugin settings and click **Initialize Repo**.

### "Invalid GitHub token or repository not found"

Either the PAT is incorrect or has expired, or the repository URL is wrong.  
**Fix:**
1. [Generate a new PAT](https://github.com/settings/tokens/new?scopes=repo&description=Obsidian+GitHub+Sync) with the `repo` scope
2. Paste it into **Settings → GitHub Sync → Personal Access Token**
3. Verify the repository URL is the full HTTPS URL (not SSH)

### "No network connection or GitHub is unreachable"

Obsidian cannot reach `github.com`.  
**Fix:** Check your internet connection. If you are behind a proxy, configure `HTTP_PROXY` / `HTTPS_PROXY` in your environment before launching Obsidian.

### "Push rejected: the remote has changes you don't have locally"

Someone else pushed to the branch (or you pushed from another machine) since your last pull.  
**Fix:** Run **GitHub Sync: Pull** first, resolve any conflicts, then run **GitHub Sync: Push**.

### Nothing happens when I click the status bar

Make sure the plugin is enabled in **Settings → Community Plugins** and that you have configured a valid repository URL.

### The spinning icon never stops

A sync is still running, or it crashed before it could reset the state. Disable and re-enable the plugin in **Community Plugins** to reset the state.

### "git: command not found" / "git is not recognized"

Git is not on your system `PATH`.  
- **macOS:** Install Xcode Command Line Tools: `xcode-select --install`  
- **Linux:** `sudo apt install git` (Debian/Ubuntu) or the equivalent for your distro  
- **Windows:** Install [Git for Windows](https://gitforwindows.org/) and ensure "Add Git to PATH" is selected during installation

---

## FAQ

**Does this work with private repositories?**  
Yes. Set your PAT in the settings and the plugin will authenticate automatically.

**Does this work with SSH remotes?**  
Partially. The token injection only applies to HTTPS URLs. If you configure an SSH remote, git will use your system's SSH key as normal — just leave the PAT field empty.

**Can I use this with a self-hosted GitHub Enterprise instance?**  
Yes. Enter your instance's HTTPS URL in the repository field. Token injection supports any HTTPS URL.

**Will it overwrite my manual git commits?**  
No. The plugin only ever _adds_ commits on top of whatever history exists. It never force-pushes or rewrites history.

**Can I use a different branch per device?**  
Yes. Set a different branch name in settings on each device and manage merging manually, or use the same branch and rely on `pull before push` to keep things in sync.

**Does it work on mobile?**  
No. The plugin uses Node.js `child_process` to run native `git` commands. This API is only available in the Obsidian desktop app. The `manifest.json` marks it as `isDesktopOnly: true`.

**Is there a way to exclude specific files from syncing?**  
Yes. Add glob patterns to the **.gitignore Patterns** field in settings and click **Write .gitignore**. Standard `.gitignore` syntax is supported.

---

## Contributing

Pull requests are welcome!

1. Fork the repository
2. Create a feature branch: `git checkout -b feat/my-feature`
3. Make your changes and run `npm run build` to verify it compiles
4. Commit: `git commit -m "feat: describe your change"`
5. Push and open a PR

Please open an issue first for large changes so we can discuss the approach.

---

## License

MIT © Ali Abdelmoaty.