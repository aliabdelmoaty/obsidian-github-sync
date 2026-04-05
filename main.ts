import { Plugin, Notice, TFile } from "obsidian";
import {
  GitHubSyncSettings,
  DEFAULT_SETTINGS,
  GitHubSyncSettingTab,
} from "./settings";
import { GitManager } from "./sync";
import { StatusBarManager } from "./statusBar";
import { StatusModal, LogModal } from "./modals";

// ─── Plugin ───────────────────────────────────────────────────────────────────

/**
 * Main entry point for the GitHub Sync Obsidian plugin.
 *
 * Responsibilities:
 *  - Load / save settings
 *  - Instantiate and wire together GitManager, StatusBarManager
 *  - Register commands in the Command Palette
 *  - Manage the auto-sync interval
 *  - Manage the file-change listener (debounced commit + push)
 *  - Kick off startup pull when configured
 */
export default class GitHubSyncPlugin extends Plugin {
  /** Persisted user settings */
  public settings!: GitHubSyncSettings;

  /** All git operations go through this manager */
  public gitManager!: GitManager;

  /** Controls the status bar item */
  public statusBarManager!: StatusBarManager;

  // ── Internal state ────────────────────────────────────────────────────────

  /** Handle for the auto-sync setInterval, or null when disabled */
  private autoSyncIntervalId: number | null = null;

  /** Handle for the file-change debounce timer */
  private fileChangeDebouncerId: number | null = null;

  /** Whether a sync is currently in progress (prevents overlapping runs) */
  private isSyncing = false;

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async onload(): Promise<void> {
    // 1. Load persisted settings (merged with defaults for forward compat)
    await this.loadSettings();

    // 2. Core managers
    this.gitManager = new GitManager(this.app, this.settings);

    this.statusBarManager = new StatusBarManager(
      this,
      this.settings,
      () => void this.runFullSync(),
    );

    // 3. Settings tab
    this.addSettingTab(new GitHubSyncSettingTab(this.app, this));

    // 4. Command Palette entries
    this.registerCommands();

    // 5. Auto-sync interval
    this.restartAutoSync();

    // 6. File-change listener
    this.restartFileChangeListener();

    // 7. Startup pull (delayed so Obsidian has time to fully initialise)
    if (this.settings.syncOnStartup) {
      window.setTimeout(() => {
        void this.runPull();
      }, 3000);
    }

    console.log("[GitHub Sync] Plugin loaded.");
  }

  onunload(): void {
    this.stopAutoSync();
    this.cancelFileChangeDebounce();
    this.statusBarManager.destroy();
    console.log("[GitHub Sync] Plugin unloaded.");
  }

  // ─── Settings I/O ─────────────────────────────────────────────────────────

  /** Load settings from Obsidian's data store, falling back to defaults. */
  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<GitHubSyncSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved ?? {});
  }

  /** Persist settings and propagate the new values to all sub-systems. */
  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.gitManager.updateSettings(this.settings);
    this.statusBarManager.updateSettings(this.settings);
  }

  // ─── Auto-Sync Management ─────────────────────────────────────────────────

  /**
   * Start (or restart) the auto-sync interval using the current settings.
   * Called on load and whenever the user changes related settings.
   */
  public restartAutoSync(): void {
    this.stopAutoSync();

    if (!this.settings.autoSyncEnabled) return;

    const intervalMs = this.settings.autoSyncInterval * 60 * 1000;

    this.autoSyncIntervalId = window.setInterval(() => {
      void this.runFullSync();
    }, intervalMs);
  }

  /** Clear the auto-sync interval. */
  private stopAutoSync(): void {
    if (this.autoSyncIntervalId !== null) {
      window.clearInterval(this.autoSyncIntervalId);
      this.autoSyncIntervalId = null;
    }
  }

  // ─── File-Change Listener ─────────────────────────────────────────────────

  /**
   * Register (or re-register) the vault modify listener that triggers a
   * debounced Stage → Commit → Push when a file is saved.
   * Called on load and whenever the user toggles the setting.
   */
  public restartFileChangeListener(): void {
    // The event is registered via this.registerEvent so Obsidian cleans it up
    // automatically on unload.  We can't "unregister" individual events
    // mid-session, but we gate the actual sync behind the settings flag so
    // toggling it off immediately stops any further syncs.
    if (!this.settings.syncOnFileChange) {
      this.cancelFileChangeDebounce();
      return;
    }

    this.registerEvent(
      this.app.vault.on("modify", (_file: TFile) => {
        if (!this.settings.syncOnFileChange) return;
        this.debouncedFileChangeSync();
      }),
    );
  }

  /**
   * Debounced handler for the file-change event.
   * Waits 30 seconds after the last modify event before committing.
   */
  private debouncedFileChangeSync(): void {
    this.cancelFileChangeDebounce();

    this.fileChangeDebouncerId = window.setTimeout(() => {
      this.fileChangeDebouncerId = null;
      void this.runPushAll();
    }, 30_000);
  }

  /** Cancel any pending file-change debounce timer. */
  private cancelFileChangeDebounce(): void {
    if (this.fileChangeDebouncerId !== null) {
      window.clearTimeout(this.fileChangeDebouncerId);
      this.fileChangeDebouncerId = null;
    }
  }

  // ─── Sync Runners ─────────────────────────────────────────────────────────

  /**
   * Perform a pull, updating the status bar throughout.
   * Guards against concurrent sync operations.
   */
  public async runPull(): Promise<void> {
    if (this.isSyncing) {
      new Notice("⏳ A sync is already in progress — please wait.");
      return;
    }

    this.isSyncing = true;
    this.statusBarManager.setSyncing();

    try {
      const success = await this.gitManager.pull();
      if (success) {
        this.statusBarManager.setSuccess();
      } else {
        this.statusBarManager.setFailed();
      }
    } catch (err) {
      console.error("[GitHub Sync] Unexpected error during pull:", err);
      this.statusBarManager.setFailed();
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Stage → Commit → Push (optionally pulling first based on settings).
   * Updates the status bar throughout.
   * Guards against concurrent sync operations.
   */
  public async runPushAll(): Promise<void> {
    if (this.isSyncing) {
      new Notice("⏳ A sync is already in progress — please wait.");
      return;
    }

    this.isSyncing = true;
    this.statusBarManager.setSyncing();

    try {
      const success = await this.gitManager.pushAll();
      if (success) {
        this.statusBarManager.setSuccess();
      } else {
        this.statusBarManager.setFailed();
      }
    } catch (err) {
      console.error("[GitHub Sync] Unexpected error during push:", err);
      this.statusBarManager.setFailed();
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Full sync: Pull → Stage → Commit → Push.
   * Updates the status bar throughout.
   * Guards against concurrent sync operations.
   */
  public async runFullSync(): Promise<void> {
    if (this.isSyncing) {
      new Notice("⏳ A sync is already in progress — please wait.");
      return;
    }

    this.isSyncing = true;
    this.statusBarManager.setSyncing();

    try {
      const success = await this.gitManager.fullSync();
      if (success) {
        this.statusBarManager.setSuccess();
      } else {
        this.statusBarManager.setFailed();
      }
    } catch (err) {
      console.error("[GitHub Sync] Unexpected error during full sync:", err);
      this.statusBarManager.setFailed();
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * First-time pull: merges remote history into a freshly-initialised vault.
   * Delegates to GitManager.initialPull() which uses --allow-unrelated-histories.
   * Called from the settings "Initial Pull" button and the command palette.
   */
  public async runInitialPull(): Promise<void> {
    if (this.isSyncing) {
      new Notice("⏳ A sync is already in progress — please wait.");
      return;
    }

    this.isSyncing = true;
    this.statusBarManager.setSyncing();

    try {
      const success = await this.gitManager.initialPull();
      if (success) {
        this.statusBarManager.setSuccess();
      } else {
        this.statusBarManager.setFailed();
      }
    } catch (err) {
      console.error("[GitHub Sync] Unexpected error during initial pull:", err);
      this.statusBarManager.setFailed();
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Fetch `git status` output and open the StatusModal.
   */
  private async runShowStatus(): Promise<void> {
    const output = await this.gitManager.status();
    if (output !== null) {
      new StatusModal(this.app, output).open();
    }
  }

  /**
   * Fetch `git log` output and open the LogModal.
   */
  private async runShowLog(): Promise<void> {
    const output = await this.gitManager.log();
    if (output !== null) {
      new LogModal(this.app, output).open();
    }
  }

  // ─── Commands ─────────────────────────────────────────────────────────────

  /** Register all plugin commands with the Obsidian Command Palette. */
  private registerCommands(): void {
    // ── Pull ───────────────────────────────────────────────────────────────
    this.addCommand({
      id: "github-sync-pull",
      name: "Pull",
      callback: () => void this.runPull(),
    });

    // ── Push (Stage → Commit → Push) ───────────────────────────────────────
    this.addCommand({
      id: "github-sync-push",
      name: "Push",
      callback: () => void this.runPushAll(),
    });

    // ── Full Sync (Pull → Stage → Commit → Push) ───────────────────────────
    this.addCommand({
      id: "github-sync-full",
      name: "Full Sync",
      callback: () => void this.runFullSync(),
    });

    // ── Show Status ────────────────────────────────────────────────────────
    this.addCommand({
      id: "github-sync-status",
      name: "Show Status",
      callback: () => void this.runShowStatus(),
    });

    // ── Show Log ───────────────────────────────────────────────────────────
    this.addCommand({
      id: "github-sync-log",
      name: "Show Log",
      callback: () => void this.runShowLog(),
    });

    // ── Initial Pull (first-time setup) ────────────────────────────────────
    this.addCommand({
      id: "github-sync-initial-pull",
      name: "Initial Pull (merge remote into vault)",
      callback: () => void this.runInitialPull(),
    });
  }
}
