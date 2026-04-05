import {
  App,
  Notice,
  PluginSettingTab,
  Setting,
  TextAreaComponent,
} from "obsidian";
import type GitHubSyncPlugin from "./main";

// ─── Settings Interface ────────────────────────────────────────────────────────

/**
 * All user-configurable settings for the GitHub Sync plugin.
 */
export interface GitHubSyncSettings {
  /** Full GitHub repository URL, e.g. https://github.com/user/vault */
  githubRepo: string;

  /** Personal Access Token for authentication (never written to git config) */
  githubToken: string;

  /** Branch to sync with, e.g. "main" or "master" */
  branch: string;

  /**
   * Commit message template.
   * The placeholder {{date}} is replaced with the current ISO timestamp at
   * commit time.
   */
  commitMessage: string;

  /** Whether to automatically sync on a fixed interval */
  autoSyncEnabled: boolean;

  /** Interval between automatic syncs, in minutes */
  autoSyncInterval: number;

  /** Pull from remote when Obsidian starts (3-second delay applied) */
  syncOnStartup: boolean;

  /**
   * Stage → Commit → Push after every file-save event.
   * The handler is debounced by 30 seconds to avoid excessive commits.
   */
  syncOnFileChange: boolean;

  /** Display the last-sync timestamp in the Obsidian status bar */
  showStatusBar: boolean;

  /** Always perform a pull before pushing to reduce conflicts */
  pullBeforePush: boolean;

  /**
   * Newline-separated glob patterns to append to the vault's .gitignore.
   * Written once when the user saves settings.
   */
  ignorePatterns: string;

  /**
   * Git commit author name — written to the local repo config (not global).
   * Used so commits work even if the user has no global git config.
   */
  gitUserName: string;

  /**
   * Git commit author email — written to the local repo config (not global).
   */
  gitUserEmail: string;
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

export const DEFAULT_SETTINGS: GitHubSyncSettings = {
  githubRepo: "",
  githubToken: "",
  branch: "main",
  commitMessage: "vault sync: {{date}}",
  autoSyncEnabled: false,
  autoSyncInterval: 10,
  syncOnStartup: false,
  syncOnFileChange: false,
  showStatusBar: true,
  pullBeforePush: true,
  ignorePatterns:
    ".obsidian/workspace\n.obsidian/workspace.json\n.obsidian/cache",
  gitUserName: "Obsidian GitHub Sync",
  gitUserEmail: "obsidian-sync@users.noreply.github.com",
};

// ─── Settings Tab ──────────────────────────────────────────────────────────────

export class GitHubSyncSettingTab extends PluginSettingTab {
  private readonly plugin: GitHubSyncPlugin;

  constructor(app: App, plugin: GitHubSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /** Render the full settings UI. Called every time the tab is opened. */
  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    // ── Header ────────────────────────────────────────────────────────────
    containerEl.createEl("h2", { text: "GitHub Sync Settings" });

    // ── Git Identity ──────────────────────────────────────────────────────
    containerEl.createEl("h3", { text: "Git Identity" });

    const identityDesc = containerEl.createEl("p", {
      cls: "setting-item-description",
    });
    identityDesc.setText(
      "These values are stored in the local repo config (.git/config) only — " +
        "your global ~/.gitconfig is never modified. " +
        "Required for commits to work when no global git user is configured.",
    );

    new Setting(containerEl)
      .setName("Author name")
      .setDesc("The name that will appear in git commit history.")
      .addText((text) =>
        text
          .setPlaceholder("Obsidian GitHub Sync")
          .setValue(this.plugin.settings.gitUserName)
          .onChange(async (value) => {
            this.plugin.settings.gitUserName =
              value.trim() || "Obsidian GitHub Sync";
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Author email")
      .setDesc("The email that will appear in git commit history.")
      .addText((text) =>
        text
          .setPlaceholder("obsidian-sync@users.noreply.github.com")
          .setValue(this.plugin.settings.gitUserEmail)
          .onChange(async (value) => {
            this.plugin.settings.gitUserEmail =
              value.trim() || "obsidian-sync@users.noreply.github.com";
            await this.plugin.saveSettings();
          }),
      );

    // ── Repository ────────────────────────────────────────────────────────
    containerEl.createEl("h3", { text: "Repository" });

    new Setting(containerEl)
      .setName("GitHub repository URL")
      .setDesc(
        "Full HTTPS URL of your GitHub repository " +
          "(e.g. https://github.com/username/my-vault)",
      )
      .addText((text) =>
        text
          .setPlaceholder("https://github.com/username/vault")
          .setValue(this.plugin.settings.githubRepo)
          .onChange(async (value) => {
            this.plugin.settings.githubRepo = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Personal Access Token")
      .setDesc(
        "GitHub PAT with 'repo' scope. " +
          "Stored in Obsidian's data.json — never written to git config.",
      )
      .addText((text) => {
        text
          .setPlaceholder("ghp_xxxxxxxxxxxxxxxxxxxx")
          .setValue(this.plugin.settings.githubToken)
          .onChange(async (value) => {
            this.plugin.settings.githubToken = value.trim();
            await this.plugin.saveSettings();
          });
        // Mask the input field like a password
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
      });

    new Setting(containerEl)
      .setName("Branch")
      .setDesc("The remote branch to pull from and push to.")
      .addText((text) =>
        text
          .setPlaceholder("main")
          .setValue(this.plugin.settings.branch)
          .onChange(async (value) => {
            this.plugin.settings.branch = value.trim() || "main";
            await this.plugin.saveSettings();
          }),
      );

    // ── Actions ───────────────────────────────────────────────────────────
    containerEl.createEl("h3", { text: "Repository Actions" });

    new Setting(containerEl)
      .setName("Initialize repository")
      .setDesc(
        "Run 'git init' and set the remote origin to the URL above. " +
          "Safe to run if the vault is already a git repo.",
      )
      .addButton((btn) =>
        btn
          .setButtonText("Initialize Repo")
          .setCta()
          .onClick(async () => {
            await this.plugin.gitManager.initRepo(
              this.plugin.settings.githubRepo,
            );
          }),
      );

    new Setting(containerEl)
      .setName("Initial pull (first-time setup)")
      .setDesc(
        "Pull remote files into this vault for the first time. " +
          "Merges remote history with local files — use this when the remote repo already has content. " +
          "Runs 'git pull --allow-unrelated-histories'.",
      )
      .addButton((btn) =>
        btn
          .setButtonText("Initial Pull")
          .setCta()
          .onClick(async () => {
            await this.plugin.runInitialPull();
          }),
      );

    new Setting(containerEl)
      .setName("Test connection")
      .setDesc(
        "Run 'git remote -v' to verify the remote is configured correctly.",
      )
      .addButton((btn) =>
        btn.setButtonText("Test Connection").onClick(async () => {
          await this.plugin.gitManager.testConnection();
        }),
      );

    // ── Commit ────────────────────────────────────────────────────────────
    containerEl.createEl("h3", { text: "Commit" });

    new Setting(containerEl)
      .setName("Commit message template")
      .setDesc(
        "Template used for every auto-generated commit. " +
          "{{date}} is replaced with the current ISO 8601 timestamp.",
      )
      .addText((text) =>
        text
          .setPlaceholder("vault sync: {{date}}")
          .setValue(this.plugin.settings.commitMessage)
          .onChange(async (value) => {
            this.plugin.settings.commitMessage =
              value.trim() || "vault sync: {{date}}";
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Pull before push")
      .setDesc(
        "Always pull the latest remote changes before pushing. " +
          "Recommended to avoid rejected pushes.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.pullBeforePush)
          .onChange(async (value) => {
            this.plugin.settings.pullBeforePush = value;
            await this.plugin.saveSettings();
          }),
      );

    // ── Auto-Sync ─────────────────────────────────────────────────────────
    containerEl.createEl("h3", { text: "Automatic Sync" });

    new Setting(containerEl)
      .setName("Enable auto-sync")
      .setDesc(
        "Automatically perform a full sync (pull → commit → push) " +
          "on the interval defined below.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoSyncEnabled)
          .onChange(async (value) => {
            this.plugin.settings.autoSyncEnabled = value;
            await this.plugin.saveSettings();
            // Restart the interval immediately with the new setting
            this.plugin.restartAutoSync();
          }),
      );

    new Setting(containerEl)
      .setName("Auto-sync interval (minutes)")
      .setDesc("How often to auto-sync when auto-sync is enabled.")
      .addSlider((slider) =>
        slider
          .setLimits(1, 120, 1)
          .setValue(this.plugin.settings.autoSyncInterval)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.autoSyncInterval = value;
            await this.plugin.saveSettings();
            this.plugin.restartAutoSync();
          }),
      );

    new Setting(containerEl)
      .setName("Sync on startup")
      .setDesc(
        "Pull from the remote when Obsidian loads " +
          "(delayed by 3 seconds to allow Obsidian to finish initialising).",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.syncOnStartup)
          .onChange(async (value) => {
            this.plugin.settings.syncOnStartup = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Sync on file change")
      .setDesc(
        "Stage → Commit → Push automatically whenever a file is saved. " +
          "Debounced by 30 seconds to batch rapid edits into a single commit.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.syncOnFileChange)
          .onChange(async (value) => {
            this.plugin.settings.syncOnFileChange = value;
            await this.plugin.saveSettings();
            this.plugin.restartFileChangeListener();
          }),
      );

    // ── UI ────────────────────────────────────────────────────────────────
    containerEl.createEl("h3", { text: "Interface" });

    new Setting(containerEl)
      .setName("Show status bar")
      .setDesc(
        "Display the last sync time and sync state in the Obsidian status bar. " +
          "Click it to trigger a full sync.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showStatusBar)
          .onChange(async (value) => {
            this.plugin.settings.showStatusBar = value;
            await this.plugin.saveSettings();
            this.plugin.statusBarManager.setVisibility(value);
          }),
      );

    // ── .gitignore ────────────────────────────────────────────────────────
    containerEl.createEl("h3", { text: ".gitignore Patterns" });

    const ignoreDesc = containerEl.createEl("p", {
      cls: "setting-item-description",
    });
    ignoreDesc.setText(
      "Newline-separated glob patterns that will be written to the vault's " +
        ".gitignore file when you save settings. " +
        "These prevent Obsidian internals from being committed.",
    );

    // Use a full-width textarea for multi-line patterns
    let ignoreTextArea: TextAreaComponent;
    new Setting(containerEl)
      .setName("Ignored file patterns")
      .addTextArea((ta) => {
        ignoreTextArea = ta;
        ta.setValue(this.plugin.settings.ignorePatterns)
          .setPlaceholder(
            ".obsidian/workspace\n.obsidian/workspace.json\n.obsidian/cache",
          )
          .onChange(async (value) => {
            this.plugin.settings.ignorePatterns = value;
            await this.plugin.saveSettings();
          });
        ta.inputEl.rows = 6;
        ta.inputEl.style.width = "100%";
        ta.inputEl.style.fontFamily = "monospace";
        ta.inputEl.style.fontSize = "12px";
      });

    new Setting(containerEl)
      .setName("Write .gitignore now")
      .setDesc(
        "Immediately write the patterns above into the vault's .gitignore file.",
      )
      .addButton((btn) =>
        btn.setButtonText("Write .gitignore").onClick(async () => {
          await this.plugin.gitManager.writeGitignore(
            this.plugin.settings.ignorePatterns,
          );
          new Notice("✅ .gitignore updated.");
        }),
      );

    // ── Footer ────────────────────────────────────────────────────────────
    const footer = containerEl.createEl("div", {
      cls: "github-sync-footer",
    });
    footer.style.marginTop = "2rem";
    footer.style.borderTop = "1px solid var(--background-modifier-border)";
    footer.style.paddingTop = "1rem";
    footer.style.color = "var(--text-muted)";
    footer.style.fontSize = "12px";
    footer.createEl("p", {
      text: "GitHub Sync v1.0.0 — Token is stored locally and never sent anywhere except GitHub.",
    });
  }
}
