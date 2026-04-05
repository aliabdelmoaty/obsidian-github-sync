# GitHub Sync - Obsidian Plugin

Sync your Obsidian vault with a GitHub repository using native git commands.
The plugin supports one-click sync, scheduled sync, sync-on-save, conflict guidance, status/log modals, and first-time setup flows for both empty and already-populated remotes.

## Table of Contents

- [What This Plugin Does](#what-this-plugin-does)
- [Requirements](#requirements)
- [Quick Setup (Step-by-Step)](#quick-setup-step-by-step)
- [First-Time Setup Scenarios](#first-time-setup-scenarios)
- [Installation](#installation)
- [Build From Source](#build-from-source)
- [Settings Reference](#settings-reference)
- [Commands Reference](#commands-reference)
- [How Sync Works](#how-sync-works)
- [Status Bar States](#status-bar-states)
- [Conflict Resolution Guide](#conflict-resolution-guide)
- [Security and Token Handling](#security-and-token-handling)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License](#license)

## What This Plugin Does

GitHub Sync brings common git tasks directly into Obsidian so you do not have to switch to a terminal for normal vault syncing.

| Feature | Details |
|---|---|
| Full Sync | Pull -> Stage all -> Commit -> Push in one action |
| Pull | Fetches and merges latest remote changes |
| Push | Stages all changes, commits with your template, and pushes |
| Initial Pull | Handles first-time merge with unrelated histories |
| Auto-Sync | Runs Full Sync on a configurable timer (1 to 120 min) |
| Sync On Startup | Pulls after Obsidian starts (3-second delay) |
| Sync On File Change | Debounced Stage -> Commit -> Push after saves |
| Conflict Modal | Lists conflicted files + clear resolution steps |
| Status Modal | Shows raw git status output inside Obsidian |
| Log Modal | Shows last 20 commits from git log --oneline |
| Status Bar | Live state indicator + last successful sync time |
| .gitignore Helper | Appends ignore patterns from settings |
| Local Git Identity | Sets local git user.name and user.email automatically |
| Token Safety | Token is injected in-memory only, not persisted to git config |

## Requirements

- Obsidian desktop app 1.0.0 or later
- Git installed and available on your PATH
- GitHub repository URL (HTTPS recommended)
- Personal Access Token (PAT) with repo scope for HTTPS auth

Check git installation:

```bash
git --version
```

Install git if missing:

- macOS: xcode-select --install
- Ubuntu/Debian: sudo apt install git
- Windows: install from https://gitforwindows.org/

Generate PAT:

- https://github.com/settings/tokens/new?scopes=repo&description=Obsidian+GitHub+Sync

## Quick Setup (Step-by-Step)

Use this if you are setting up the plugin for the first time.

1. Install and enable the plugin from Obsidian Community Plugins.
2. Open Settings -> GitHub Sync.
3. Fill Repository section:
   - GitHub repository URL (full HTTPS URL)
   - Personal Access Token (repo scope)
   - Branch (usually main)
4. Fill Git Identity section:
   - Author name
   - Author email
5. Click Initialize Repo.
6. Choose setup path:
   - Remote already has files: click Initial Pull.
   - Remote is empty: skip Initial Pull and continue.
7. Click Test Connection and confirm origin is shown correctly.
8. Optional: edit Commit message template and .gitignore patterns.
9. Run GitHub Sync: Full Sync once from Command Palette.
10. Confirm success:
   - Status bar shows Synced: just now (or similar)
   - GitHub repo shows your latest commit

## First-Time Setup Scenarios

### Scenario A: Remote repository already has content

Use Initial Pull.

Why: local vault history and remote history may not share a common ancestor.

Flow:

1. Initialize Repo
2. Initial Pull
3. Resolve conflicts if prompted
4. Push

The Initial Pull flow does:

1. Scans for nested git repos and excludes them from tracking
2. Stages and snapshots local files
3. Pulls with --allow-unrelated-histories

### Scenario B: Remote repository is empty

Use normal first push.

Flow:

1. Initialize Repo
2. Push (or Full Sync)

### Scenario C: Existing local git repo in vault

If your vault already has a .git directory, Initialize Repo is still safe and will update origin URL if needed.

## Installation

### Community Plugins (recommended)

1. Obsidian -> Settings -> Community Plugins -> Browse
2. Search for GitHub Sync
3. Install
4. Enable

### Manual Installation

1. Download from Releases:
   - main.js
   - manifest.json
2. Create directory:

```text
<your-vault>/.obsidian/plugins/obsidian-github-sync/
```

3. Copy files into that directory
4. Restart Obsidian (or reload plugins)
5. Enable GitHub Sync

## Build From Source

Use this for local development or contributions.

1. Clone repository into your vault plugins folder:

```bash
cd /path/to/your-vault/.obsidian/plugins/
git clone https://github.com/yourname/obsidian-github-sync
cd obsidian-github-sync
```

2. Install dependencies:

```bash
npm install
```

3. Build:

```bash
npm run build
```

4. Or run watch mode during development:

```bash
npm run dev
```

5. In Obsidian, enable the plugin.

Tip: in watch mode, use Reload app without saving (Ctrl/Cmd + R) for quick iteration.

## Settings Reference

Open Settings -> GitHub Sync.

### Git Identity

| Setting | Purpose |
|---|---|
| Author name | Written to local git config (user.name) |
| Author email | Written to local git config (user.email) |

Notes:

- Applied to local repository config only
- Global ~/.gitconfig is not modified

### Repository

| Setting | Purpose |
|---|---|
| GitHub repository URL | Full HTTPS repository URL |
| Personal Access Token | Used for auth with HTTPS remotes |
| Branch | Pull/push target branch |

Actions:

- Initialize Repo: runs git init and sets/updates origin
- Initial Pull: first-time merge for unrelated histories
- Test Connection: shows git remote -v output (token stripped)

### Commit

| Setting | Purpose |
|---|---|
| Commit message template | Supports {{date}} placeholder |
| Pull before push | Pulls before push to reduce rejections/conflicts |

### Automatic Sync

| Setting | Default | Purpose |
|---|---|---|
| Enable auto-sync | off | Run Full Sync on interval |
| Auto-sync interval (minutes) | 10 | Interval between auto runs |
| Sync on startup | off | Pull after startup delay |
| Sync on file change | off | Debounced Stage -> Commit -> Push on modify |

### Interface

| Setting | Default | Purpose |
|---|---|---|
| Show status bar | on | Shows sync state and last successful sync time |

### .gitignore Patterns

- Add one pattern per line
- Click Write .gitignore to append new unique patterns

Default patterns:

```text
.obsidian/workspace
.obsidian/workspace.json
.obsidian/cache
```

## Commands Reference

All commands appear in Command Palette with GitHub Sync prefix.

| Command | Action |
|---|---|
| GitHub Sync: Pull | Pull latest changes |
| GitHub Sync: Push | Stage all -> Commit -> Push |
| GitHub Sync: Full Sync | Pull -> Stage -> Commit -> Push |
| GitHub Sync: Initial Pull (merge remote into vault) | First-time unrelated-history merge |
| GitHub Sync: Show Status | Open git status modal |
| GitHub Sync: Show Log | Open git log modal (20 commits) |

## How Sync Works

### Pull

1. Build authenticated URL in memory
2. Run git pull origin <branch>
3. If unrelated histories are detected, retries with --allow-unrelated-histories
4. On conflict, opens conflict modal with file list and instructions

### Push

1. Optional pull first (if Pull before push enabled)
2. Stage all changes (git add -A)
3. Ensure local git identity is configured
4. Commit using template with {{date}} replacement
5. Push to origin/<branch>

### Full Sync

1. Pull
2. Stage all
3. Commit
4. Push

### Sync on File Change

1. Vault modify event occurs
2. 30-second debounce starts
3. Additional changes reset timer
4. After inactivity, Push flow runs

## Status Bar States

| State | Icon | Meaning |
|---|---|---|
| idle | ↕ | Never synced in this session |
| syncing | ↻ | Sync currently running |
| success | ↕ | Last sync succeeded, label shows relative time |
| failed | ✕ | Last sync failed |

Clicking status bar item triggers Full Sync.

## Conflict Resolution Guide

If pull results in conflicts, resolve before pushing.

1. Open each conflicted file listed in modal
2. Find markers:

```text
<<<<<<< HEAD
Your local changes
=======
Incoming remote changes
>>>>>>> origin/main
```

3. Keep desired content
4. Remove markers
5. Save files
6. Run GitHub Sync: Push

Use Copy file list in modal if you want to paste conflicted paths elsewhere.

## Security and Token Handling

- Token is stored in plugin settings (Obsidian data.json)
- Token is injected into URL only in memory for git command execution
- Token is not written to .git/config
- Token is not shown in notices/log output
- Test Connection output strips embedded token before display

Recommended:

- Add .obsidian/plugins/obsidian-github-sync/data.json to .gitignore if you sync .obsidian folder
- Use fine-grained or limited-scope tokens where possible
- Rotate PAT periodically

## Troubleshooting

### This vault is not a git repository

Fix: run Initialize Repo in settings.

### Invalid GitHub token or repository not found

1. Regenerate PAT with repo scope
2. Verify full HTTPS URL
3. Confirm token still active

### Push rejected because remote has new changes

Fix: Pull first, resolve conflicts if any, then Push.

### No network connection or GitHub unreachable

Check internet/proxy/firewall settings and retry.

### Nothing happens when clicking status bar

1. Ensure plugin is enabled
2. Ensure Show status bar is enabled
3. Ensure repository URL is configured

### Spinning icon never stops

Likely a stuck sync state. Disable and re-enable plugin to reset runtime state.

### git command not found

Install git and ensure it is available in PATH, then restart Obsidian.

### Dubious ownership / safe.directory warning

The plugin already passes safe.directory for git commands. If this still appears, verify vault path permissions and ownership in your OS.

### Nested repositories fail during add/commit

Use Initial Pull flow or adjust .gitignore so nested repositories are excluded.

## FAQ

### Does it work with private repositories?

Yes.

### Does it support SSH remotes?

Yes, but token injection applies only to HTTPS URLs. SSH authentication uses your system SSH setup.

### Does it support GitHub Enterprise?

Yes, with HTTPS URLs for your enterprise instance.

### Does it rewrite commit history?

No. It does not force-push or rewrite history.

### Can I use different branches on different devices?

Yes, but you must manage cross-branch merges manually.

### Does this run on mobile?

No. It is desktop-only because it uses Node child_process to run git.

### Can I exclude files/folders from sync?

Yes, via .gitignore patterns in settings.

## Contributing

Contributions are welcome.

1. Fork repository
2. Create branch: git checkout -b feat/my-feature
3. Make changes
4. Validate build: npm run build
5. Commit with clear message
6. Push and open pull request

For large changes, open an issue first to discuss design.

## License

MIT (c) Ali Abdelmoaty.