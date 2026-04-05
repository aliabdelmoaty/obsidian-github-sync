import { exec } from "child_process";
import { promisify } from "util";
import { promises as fsp } from "fs";
import * as nodePath from "path";
import { App, FileSystemAdapter, Notice } from "obsidian";
import type { GitHubSyncSettings } from "./settings";
import { ConflictModal } from "./modals";

// ─── Types ────────────────────────────────────────────────────────────────────

const execAsync = promisify(exec);

interface ExecResult {
  stdout: string;
  stderr: string;
}

/**
 * Structured error thrown by runGit() when a git command exits with a non-zero
 * status or when the process itself fails.
 */
class GitError extends Error {
  public readonly stdout: string;
  public readonly stderr: string;
  public readonly code: number | null;

  constructor(
    message: string,
    stdout: string,
    stderr: string,
    code: number | null = null,
  ) {
    super(message);
    this.name = "GitError";
    this.stdout = stdout;
    this.stderr = stderr;
    this.code = code;
  }
}

// ─── GitManager ───────────────────────────────────────────────────────────────

/**
 * Encapsulates every git operation the plugin needs.
 *
 * All public methods surface user-facing feedback through Obsidian's Notice API.
 * Heavy internal logic (URL auth injection, error classification) is private.
 *
 * Construct once in the plugin's `onload()` and pass the settings object by
 * reference so it always reflects the latest values.
 */
export class GitManager {
  private readonly app: App;
  private settings: GitHubSyncSettings;

  constructor(app: App, settings: GitHubSyncSettings) {
    this.app = app;
    this.settings = settings;
  }

  /**
   * Update the settings reference when the user saves a new configuration.
   * No need to reconstruct the entire GitManager.
   */
  public updateSettings(settings: GitHubSyncSettings): void {
    this.settings = settings;
  }

  // ─── Public Operations ──────────────────────────────────────────────────────

  /**
   * Pull the latest changes from the configured remote branch.
   * If the remote has unrelated history (e.g. first-time pull into a fresh
   * git init), automatically retries with --allow-unrelated-histories.
   *
   * @returns `true` on success, `false` if the pull was aborted due to an
   *          error (the error notice has already been shown to the user).
   */
  public async pull(): Promise<boolean> {
    const { branch } = this.settings;
    const authUrl = this.buildAuthenticatedUrl();

    if (!authUrl) return false;

    try {
      const result = await this.runGit(
        `git pull "${authUrl}" "${branch}" --no-rebase`,
      );

      // Detect merge conflicts even when the command exits successfully
      if (this.hasConflicts(result.stdout + result.stderr)) {
        const conflicted = this.extractConflictedFiles(
          result.stdout + result.stderr,
        );
        new ConflictModal(this.app, conflicted).open();
        return false;
      }

      if (
        result.stdout.includes("Already up to date") ||
        result.stdout.includes("already up-to-date")
      ) {
        new Notice("ℹ️ Already up to date.");
      } else {
        new Notice("✅ Pull successful.");
      }
      return true;
    } catch (err) {
      if (err instanceof GitError) {
        // A pull that ends in conflicts exits non-zero
        if (this.hasConflicts(err.stdout + err.stderr)) {
          const conflicted = this.extractConflictedFiles(
            err.stdout + err.stderr,
          );
          new ConflictModal(this.app, conflicted).open();
          return false;
        }

        // Remote has a separate history (fresh git init + existing remote)
        const combined = (err.stdout + err.stderr).toLowerCase();
        if (combined.includes("refusing to merge unrelated histories")) {
          return this.pullUnrelatedHistories(authUrl, branch);
        }

        this.handleGitError(err, "Pull");
      } else {
        this.handleUnknownError(err, "Pull");
      }
      return false;
    }
  }

  /**
   * First-time pull for when the remote already has content and the local
   * vault was freshly git-initialised (no common ancestor).
   * Runs: git add -A → git commit → git pull --allow-unrelated-histories
   *
   * Step 1: Stage & commit ALL local files as a snapshot so git knows about
   *         them and won't refuse the merge with "untracked files would be
   *         overwritten".
   * Step 2: Pull remote with --allow-unrelated-histories to merge both sides.
   *
   * @returns `true` on success.
   */
  public async initialPull(): Promise<boolean> {
    const { branch } = this.settings;
    const authUrl = this.buildAuthenticatedUrl();
    if (!authUrl) return false;

    await this.ensureGitUserConfig();

    // ── Step 0: find nested .git dirs and exclude them ───────────────────────
    new Notice("⏳ Preparing vault — scanning for nested git repos…", 3000);
    await this.excludeNestedGitRepos();

    // ── Step 1: snapshot all local files ────────────────────────────────────
    new Notice("⏳ Step 1/2 — Committing local vault snapshot…", 4000);

    try {
      await this.runGit("git add -A");
    } catch (err) {
      if (err instanceof GitError)
        this.handleGitError(err, "Initial Pull (stage)");
      else this.handleUnknownError(err, "Initial Pull (stage)");
      return false;
    }

    // Only commit if there is actually something staged
    try {
      const statusResult = await this.runGit("git status --porcelain");
      if (statusResult.stdout.trim().length > 0) {
        await this.runGit(
          `git commit -m "${this.escapeShellArg("initial local vault snapshot — before first remote sync")}"`,
        );
      }
    } catch (err) {
      if (err instanceof GitError) {
        // "nothing to commit" is fine — carry on
        const combined = (err.stdout + err.stderr).toLowerCase();
        if (
          !combined.includes("nothing to commit") &&
          !combined.includes("nothing added to commit")
        ) {
          this.handleGitError(err, "Initial Pull (commit)");
          return false;
        }
      } else {
        this.handleUnknownError(err, "Initial Pull (commit)");
        return false;
      }
    }

    // ── Step 2: pull remote history ──────────────────────────────────────────
    new Notice("⏳ Step 2/2 — Merging remote content into vault…", 4000);
    return this.pullUnrelatedHistories(authUrl, branch);
  }

  /**
   * Stage all changes in the vault (`git add -A`).
   *
   * @returns `true` on success.
   */
  public async stageAll(): Promise<boolean> {
    try {
      await this.runGit("git add -A");
      return true;
    } catch (err) {
      if (err instanceof GitError) {
        this.handleGitError(err, "Stage");
      } else {
        this.handleUnknownError(err, "Stage");
      }
      return false;
    }
  }

  /**
   * Commit staged changes using the configured message template.
   * The `{{date}}` placeholder is replaced with the current ISO timestamp.
   * Ensures git user.name / user.email are set locally before committing.
   *
   * @returns `true` on success, `false` if there was nothing to commit or an
   *          error occurred.
   */
  public async commit(): Promise<boolean> {
    const message = this.buildCommitMessage();

    // Make sure a git identity exists so the commit doesn't fail
    await this.ensureGitUserConfig();

    try {
      await this.runGit(`git commit -m "${this.escapeShellArg(message)}"`);
      return true;
    } catch (err) {
      if (err instanceof GitError) {
        // "nothing to commit" is not truly an error — inform and continue
        if (
          err.stdout.includes("nothing to commit") ||
          err.stderr.includes("nothing to commit") ||
          err.stdout.includes("nothing added to commit") ||
          err.stderr.includes("nothing added to commit")
        ) {
          new Notice("ℹ️ Nothing to commit, vault is up to date.");
          // Return true so callers know this stage is "done" rather than failed
          return true;
        }
        this.handleGitError(err, "Commit");
      } else {
        this.handleUnknownError(err, "Commit");
      }
      return false;
    }
  }

  /**
   * Push committed changes to the configured remote branch.
   *
   * @returns `true` on success.
   */
  public async push(): Promise<boolean> {
    const { branch } = this.settings;
    const authUrl = this.buildAuthenticatedUrl();

    if (!authUrl) return false;

    try {
      await this.runGit(`git push "${authUrl}" "${branch}"`);
      new Notice("✅ Push successful.");
      return true;
    } catch (err) {
      if (err instanceof GitError) {
        this.handleGitError(err, "Push");
      } else {
        this.handleUnknownError(err, "Push");
      }
      return false;
    }
  }

  /**
   * Stage all changed files and then commit + push them.
   * Optionally pulls first when `settings.pullBeforePush` is true.
   *
   * @returns `true` only if every step succeeded.
   */
  public async pushAll(): Promise<boolean> {
    if (this.settings.pullBeforePush) {
      const pulled = await this.pull();
      if (!pulled) return false;
    }

    const staged = await this.stageAll();
    if (!staged) return false;

    const committed = await this.commit();
    if (!committed) return false;

    return this.push();
  }

  /**
   * Full sync: Pull → Stage → Commit → Push.
   *
   * @returns `true` only if every step succeeded.
   */
  public async fullSync(): Promise<boolean> {
    const pulled = await this.pull();
    if (!pulled) return false;

    const staged = await this.stageAll();
    if (!staged) return false;

    const committed = await this.commit();
    if (!committed) return false;

    return this.push();
  }

  /**
   * Run `git status` and return the raw output string.
   *
   * @returns The git status output, or `null` on failure.
   */
  public async status(): Promise<string | null> {
    try {
      const result = await this.runGit("git status");
      return result.stdout;
    } catch (err) {
      if (err instanceof GitError) {
        this.handleGitError(err, "Status");
      } else {
        this.handleUnknownError(err, "Status");
      }
      return null;
    }
  }

  /**
   * Run `git log --oneline -20` and return the raw output string.
   *
   * @returns The git log output, or `null` on failure.
   */
  public async log(): Promise<string | null> {
    try {
      const result = await this.runGit("git log --oneline -20");
      return result.stdout;
    } catch (err) {
      if (err instanceof GitError) {
        // An empty repo with no commits is not a real error for the user
        if (
          err.stderr.includes("does not have any commits yet") ||
          err.stderr.includes("bad default revision") ||
          err.stdout.includes("does not have any commits")
        ) {
          return "(no commits yet)";
        }
        this.handleGitError(err, "Log");
      } else {
        this.handleUnknownError(err, "Log");
      }
      return null;
    }
  }

  /**
   * Initialise a new git repo in the vault root and set the remote origin.
   * If the vault is already a git repo the `git init` is a safe no-op.
   *
   * @param repoUrl The HTTPS remote URL to assign to `origin`.
   */
  public async initRepo(repoUrl: string): Promise<void> {
    if (!repoUrl) {
      new Notice("⚠️ Please enter a GitHub repository URL in settings first.");
      return;
    }

    try {
      // git init is idempotent — safe even if already initialised
      await this.runGit("git init");

      // Write local user identity so commits work without a global git config
      await this.ensureGitUserConfig();

      // Check whether origin already exists
      let originExists = false;
      try {
        const remoteResult = await this.runGit("git remote get-url origin");
        originExists = remoteResult.stdout.trim().length > 0;
      } catch {
        originExists = false;
      }

      if (originExists) {
        // Update the existing remote URL instead of failing
        await this.runGit(`git remote set-url origin "${repoUrl}"`);
        new Notice(
          "✅ Repository already initialised — remote origin updated.",
        );
      } else {
        await this.runGit(`git remote add origin "${repoUrl}"`);
        new Notice("✅ Repository initialised and remote origin set.");
      }

      // Write initial .gitignore
      await this.writeGitignore(this.settings.ignorePatterns);
    } catch (err) {
      if (err instanceof GitError) {
        this.handleGitError(err, "Init");
      } else {
        this.handleUnknownError(err, "Init");
      }
    }
  }

  /**
   * Run `git remote -v` and display the result in an Obsidian Notice.
   * Used by the settings "Test Connection" button.
   */
  public async testConnection(): Promise<void> {
    try {
      const result = await this.runGit("git remote -v");
      const output = result.stdout.trim();
      if (output.length === 0) {
        new Notice(
          "⚠️ No remotes configured. Use 'Initialize Repo' in settings.",
        );
      } else {
        // Strip any embedded token from the output before showing the user
        const sanitised = this.stripTokenFromOutput(output);
        new Notice(`🔗 Remotes:\n${sanitised}`, 8000);
      }
    } catch (err) {
      if (err instanceof GitError) {
        this.handleGitError(err, "Test Connection");
      } else {
        this.handleUnknownError(err, "Test Connection");
      }
    }
  }

  /**
   * Write (or overwrite) the vault's `.gitignore` file with the supplied
   * newline-separated patterns, merged with any existing non-duplicate entries.
   *
   * @param patterns Newline-separated list of glob patterns to ignore.
   */
  public async writeGitignore(patterns: string): Promise<void> {
    const vaultRoot = this.getVaultPath();
    const gitignorePath = nodePath.join(vaultRoot, ".gitignore");

    // Load existing content so we can merge without duplicating
    let existing = "";
    try {
      existing = await fsp.readFile(gitignorePath, "utf-8");
    } catch {
      // File does not yet exist — start fresh
      existing = "";
    }

    const existingLines = new Set(
      existing
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0),
    );

    const newLines = patterns
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !existingLines.has(l));

    if (newLines.length === 0) {
      // Nothing new to add
      return;
    }

    const separator =
      existing.endsWith("\n") || existing.length === 0 ? "" : "\n";
    const toAppend = `${separator}# GitHub Sync plugin\n${newLines.join("\n")}\n`;

    await fsp.appendFile(gitignorePath, toAppend, "utf-8");
  }

  // ─── Private Helpers ────────────────────────────────────────────────────────

  /**
   * Scan the vault directory tree for any subdirectory that contains its own
   * `.git` folder (i.e. a nested git repository). Git treats these as
   * submodules and refuses to stage them with `git add -A`, producing the
   * "does not have a commit checked out / adding files failed" error.
   *
   * For every nested repo found we:
   *  1. Add its relative path to `.gitignore` so git ignores it entirely.
   *  2. Emit a Notice so the user knows what was excluded.
   */
  private async excludeNestedGitRepos(): Promise<void> {
    const vaultRoot = this.getVaultPath();
    const nested = await this.findNestedGitDirs(vaultRoot, vaultRoot);

    if (nested.length === 0) return;

    const relativePaths = nested.map(
      (absPath) => nodePath.relative(vaultRoot, absPath) + "/",
    );

    await this.writeGitignore(relativePaths.join("\n"));

    new Notice(
      `ℹ️ Nested git repo(s) detected — added to .gitignore so they won't block staging:\n${relativePaths.join("\n")}`,
      8000,
    );
  }

  /**
   * Recursively walk `currentPath` looking for directories that contain a
   * `.git` entry (file or folder). Skips `node_modules` and the vault's own
   * `.git` directory.
   *
   * @param vaultRoot  Absolute path to the vault root (never descend above it)
   * @param currentPath  Directory currently being scanned
   * @returns List of absolute paths that are nested git repositories
   */
  private async findNestedGitDirs(
    vaultRoot: string,
    currentPath: string,
  ): Promise<string[]> {
    const results: string[] = [];

    let entries: import("fs").Dirent[];
    try {
      entries = await fsp.readdir(currentPath, { withFileTypes: true });
    } catch {
      return results; // unreadable directory — skip
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      // Never descend into these
      if (entry.name === ".git" || entry.name === "node_modules") continue;

      const fullPath = nodePath.join(currentPath, entry.name);

      // Check whether this subdirectory has its own .git
      const nestedGit = nodePath.join(fullPath, ".git");
      let isNestedRepo = false;
      try {
        await fsp.access(nestedGit);
        isNestedRepo = true;
      } catch {
        isNestedRepo = false;
      }

      if (isNestedRepo) {
        results.push(fullPath);
        // Do NOT recurse into it — treat the whole thing as one unit
      } else {
        // Recurse into ordinary subdirectories
        const deeper = await this.findNestedGitDirs(vaultRoot, fullPath);
        results.push(...deeper);
      }
    }

    return results;
  }

  /**
   * Retry a pull with --allow-unrelated-histories.
   * Used when the remote repo already has commits that share no ancestor with
   * the local repo (e.g. the user did git init and the remote existed first).
   */
  private async pullUnrelatedHistories(
    authUrl: string,
    branch: string,
  ): Promise<boolean> {
    try {
      const result = await this.runGit(
        `git pull "${authUrl}" "${branch}" --no-rebase --allow-unrelated-histories`,
      );

      if (this.hasConflicts(result.stdout + result.stderr)) {
        const conflicted = this.extractConflictedFiles(
          result.stdout + result.stderr,
        );
        new ConflictModal(this.app, conflicted).open();
        return false;
      }

      new Notice("✅ Pull successful — remote history merged into vault.");
      return true;
    } catch (err) {
      if (err instanceof GitError) {
        if (this.hasConflicts(err.stdout + err.stderr)) {
          const conflicted = this.extractConflictedFiles(
            err.stdout + err.stderr,
          );
          new ConflictModal(this.app, conflicted).open();
          return false;
        }
        this.handleGitError(err, "Initial Pull");
      } else {
        this.handleUnknownError(err, "Initial Pull");
      }
      return false;
    }
  }

  /**
   * Ensure git user.name and user.email are configured in the LOCAL repo
   * (.git/config). Does not touch the global ~/.gitconfig.
   * Values come from plugin settings so the user can customise them.
   */
  private async ensureGitUserConfig(): Promise<void> {
    const { gitUserName, gitUserEmail } = this.settings;

    // Check whether a local identity already exists
    let hasName = false;
    let hasEmail = false;

    try {
      const n = await this.runGit("git config --local user.name");
      hasName = n.stdout.trim().length > 0;
    } catch {
      hasName = false;
    }

    try {
      const e = await this.runGit("git config --local user.email");
      hasEmail = e.stdout.trim().length > 0;
    } catch {
      hasEmail = false;
    }

    if (!hasName) {
      const name = gitUserName?.trim() || "Obsidian GitHub Sync";
      await this.runGit(
        `git config --local user.name "${this.escapeShellArg(name)}"`,
      );
    }

    if (!hasEmail) {
      const email =
        gitUserEmail?.trim() || "obsidian-sync@users.noreply.github.com";
      await this.runGit(
        `git config --local user.email "${this.escapeShellArg(email)}"`,
      );
    }
  }

  /**
   * Execute a git command in the vault root directory.
   * Resolves with `{ stdout, stderr }` on a zero exit code.
   * Rejects with a {@link GitError} on any non-zero exit.
   *
   * `-c safe.directory=<path>` is injected automatically into every command
   * to avoid the "dubious ownership" error that occurs on WSL / cross-user
   * mounts (e.g. /mnt/E/... on WSL).
   */
  private async runGit(command: string): Promise<ExecResult> {
    const cwd = this.getVaultPath();

    // Inject safe.directory so git accepts directories owned by another
    // UID (common on WSL where Windows drives are mounted as root).
    // We replace the leading "git " with "git -c safe.directory=<cwd> "
    // so the flag applies to every sub-command without touching the
    // user's global ~/.gitconfig.
    const safeCmd = command.replace(/^git /, `git -c safe.directory="${cwd}" `);

    try {
      const result = await execAsync(safeCmd, {
        cwd,
        // Raise the buffer limit to accommodate large repos/logs
        maxBuffer: 10 * 1024 * 1024, // 10 MB
        env: {
          ...process.env,
          // Prevent git from opening an interactive pager
          GIT_TERMINAL_PROMPT: "0",
          GIT_ASKPASS: "echo",
        },
      });
      return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
    } catch (err: unknown) {
      // execAsync rejects with an Error that carries stdout, stderr, code
      if (
        err !== null &&
        typeof err === "object" &&
        "stdout" in err &&
        "stderr" in err
      ) {
        const execErr = err as { stdout: string; stderr: string; code: number };
        const stdout = execErr.stdout ?? "";
        const stderr = execErr.stderr ?? "";
        const code = execErr.code ?? null;
        throw new GitError(
          `Git command failed: ${safeCmd}`,
          stdout,
          stderr,
          code,
        );
      }
      // Re-throw if it's a completely unexpected error type
      throw err;
    }
  }

  /**
   * Resolve the absolute path to the vault root.
   * Throws if the vault adapter is not a FileSystemAdapter (i.e. not desktop).
   */
  private getVaultPath(): string {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) {
      return adapter.getBasePath();
    }
    throw new Error(
      "GitHub Sync only supports desktop vaults with a local file system.",
    );
  }

  /**
   * Build an authenticated remote URL from the configured repo URL and token.
   * The token is injected **only** in memory and never written to disk.
   *
   * Shows a Notice and returns `null` if the repo URL is not configured.
   */
  private buildAuthenticatedUrl(): string | null {
    const { githubRepo, githubToken } = this.settings;

    if (!githubRepo) {
      new Notice(
        "⚠️ No GitHub repository URL configured. Check plugin settings.",
      );
      return null;
    }

    if (!githubToken) {
      // No token — return the plain URL (works for public repos or SSH)
      return githubRepo;
    }

    // Inject token into the HTTPS URL: https://TOKEN@github.com/...
    // Handles URLs with or without an existing user info segment
    if (githubRepo.startsWith("https://")) {
      const withoutScheme = githubRepo.slice("https://".length);
      // If a token/user is already embedded, replace it
      const atIndex = withoutScheme.indexOf("@");
      if (atIndex !== -1) {
        return `https://${githubToken}@${withoutScheme.slice(atIndex + 1)}`;
      }
      return `https://${githubToken}@${withoutScheme}`;
    }

    // For SSH remotes the token injection does not apply
    return githubRepo;
  }

  /**
   * Replace the current ISO date into the commit message template.
   */
  private buildCommitMessage(): string {
    const date = new Date().toISOString();
    return this.settings.commitMessage.replace(/\{\{date\}\}/g, date);
  }

  /**
   * Escape double-quotes and backslashes in a string intended to be wrapped
   * in double-quotes inside a shell command.
   */
  private escapeShellArg(value: string): string {
    return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }

  /**
   * Determine whether a combined git output string indicates merge conflicts.
   */
  private hasConflicts(output: string): boolean {
    return (
      output.includes("CONFLICT") ||
      output.includes("Automatic merge failed") ||
      output.includes("Merge conflict")
    );
  }

  /**
   * Parse the list of conflicted file paths from a `git pull` output string.
   */
  private extractConflictedFiles(output: string): string[] {
    const files: string[] = [];
    const lines = output.split("\n");

    for (const line of lines) {
      // "CONFLICT (content): Merge conflict in path/to/file.md"
      const match = line.match(/CONFLICT.*?:\s+Merge conflict in (.+)/);
      if (match && match[1]) {
        files.push(match[1].trim());
        continue;
      }
      // "UU path/to/file.md"  (unmerged, both modified)
      const uuMatch = line.match(/^UU\s+(.+)/);
      if (uuMatch && uuMatch[1]) {
        files.push(uuMatch[1].trim());
      }
    }

    return files.length > 0
      ? files
      : ["(unable to determine — check git status)"];
  }

  /**
   * Classify a {@link GitError} and show an appropriate user-facing Notice.
   */
  private handleGitError(err: GitError, operation: string): void {
    const combined = (err.stdout + err.stderr).toLowerCase();

    // ── Unrelated histories (should be caught earlier, safety net) ─────────
    if (combined.includes("refusing to merge unrelated histories")) {
      new Notice(
        "⚠️ Remote has unrelated history. " +
          "Use 'Initial Pull' in GitHub Sync settings to merge for the first time.",
        10000,
      );
      return;
    }

    // ── Author identity not configured ────────────────────────────────────
    if (
      combined.includes("please tell me who you are") ||
      combined.includes("author identity unknown") ||
      combined.includes("user.email") ||
      combined.includes("user.name")
    ) {
      new Notice(
        "⚠️ Git author identity not set. " +
          "Fill in 'Author name' and 'Author email' in GitHub Sync settings.",
        10000,
      );
      return;
    }

    // ── Not a git repository ───────────────────────────────────────────────
    if (combined.includes("not a git repository")) {
      new Notice(
        "⚠️ This vault is not a git repository. " +
          "Use 'Initialize Repo' in GitHub Sync settings.",
        8000,
      );
      return;
    }

    // ── Authentication / token errors ─────────────────────────────────────
    if (
      combined.includes("invalid username or password") ||
      combined.includes("authentication failed") ||
      combined.includes("could not read username") ||
      combined.includes("bad credentials") ||
      combined.includes("repository not found") ||
      combined.includes("remote: invalid")
    ) {
      new Notice(
        "🔐 Sync failed: Invalid GitHub token or repository not found. " +
          "Check your settings.",
        8000,
      );
      return;
    }

    // ── Network / connectivity errors ──────────────────────────────────────
    if (
      combined.includes("could not resolve host") ||
      combined.includes("network is unreachable") ||
      combined.includes("unable to connect") ||
      combined.includes("failed to connect") ||
      combined.includes("enotfound") ||
      combined.includes("ssl") ||
      combined.includes("timed out")
    ) {
      new Notice(
        "🌐 Sync failed: No network connection or GitHub is unreachable.",
        8000,
      );
      return;
    }

    // ── Push rejected (remote has commits not in local) ───────────────────
    if (
      combined.includes("rejected") &&
      (combined.includes("non-fast-forward") ||
        combined.includes("fetch first") ||
        combined.includes("would overwrite"))
    ) {
      new Notice(
        "⚠️ Push rejected: the remote has changes you don't have locally. " +
          "Run 'Pull' first, resolve any conflicts, then push again.",
        10000,
      );
      return;
    }

    // ── Nothing to commit ─────────────────────────────────────────────────
    if (
      combined.includes("nothing to commit") ||
      combined.includes("nothing added to commit")
    ) {
      new Notice("ℹ️ Nothing to commit, vault is up to date.");
      return;
    }

    // ── Diverged branches ─────────────────────────────────────────────────
    if (combined.includes("have diverged")) {
      new Notice(
        "⚠️ Your branch and the remote have diverged. " +
          "Pull with rebase or merge to reconcile them.",
        8000,
      );
      return;
    }

    // ── Generic fallback ──────────────────────────────────────────────────
    const detail = (err.stderr || err.stdout).trim().slice(0, 300);
    console.error(
      `[GitHub Sync] ${operation} error — code: ${err.code}\nstdout: ${err.stdout}\nstderr: ${err.stderr}`,
    );
    new Notice(`❌ ${operation} failed: ${detail}`, 10000);
  }

  /**
   * Handle a completely unexpected (non-GitError) exception.
   */
  private handleUnknownError(err: unknown, operation: string): void {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[GitHub Sync] ${operation} unexpected error:`, err);
    new Notice(`❌ ${operation} failed: ${message}`, 10000);
  }

  /**
   * Remove any embedded token (user:pass@ or token@) from a URL string so it
   * is safe to display to the user.
   */
  private stripTokenFromOutput(output: string): string {
    // Match https://SOMETHING@... and replace with https://***@...
    return output.replace(/https:\/\/[^@\s]+@/g, "https://***@");
  }
}
