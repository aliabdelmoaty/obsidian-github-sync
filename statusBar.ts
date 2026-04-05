import { Plugin } from "obsidian";
import { GitHubSyncSettings } from "./settings";

/** Possible states for the status bar display */
export type SyncStatus = "idle" | "syncing" | "success" | "failed";

/**
 * Manages the status bar item that shows the current sync state
 * and last successful sync time.
 */
export class StatusBarManager {
	private statusBarEl: HTMLElement;
	private lastSyncTime: Date | null = null;
	private currentStatus: SyncStatus = "idle";
	private tickInterval: number | null = null;
	private onClickCallback: () => void;

	/**
	 * @param plugin       The plugin instance (used to create the status bar item)
	 * @param settings     Current plugin settings
	 * @param onClickSync  Callback invoked when the user clicks the status bar item
	 */
	constructor(
		plugin: Plugin,
		private settings: GitHubSyncSettings,
		onClickSync: () => void
	) {
		this.onClickCallback = onClickSync;
		this.statusBarEl = plugin.addStatusBarItem();
		this.statusBarEl.addClass("github-sync-status-bar");
		this.statusBarEl.setAttribute("aria-label", "GitHub Sync — click to sync");
		this.statusBarEl.setAttribute("aria-label-position", "top");
		this.statusBarEl.style.cursor = "pointer";

		this.statusBarEl.addEventListener("click", () => {
			this.onClickCallback();
		});

		this.setVisibility(settings.showStatusBar);
		this.render();

		// Refresh the "X min ago" label every 30 seconds
		this.tickInterval = window.setInterval(() => {
			if (this.currentStatus === "success" || this.currentStatus === "idle") {
				this.render();
			}
		}, 30_000);
	}

	/**
	 * Update the settings reference (called when settings change).
	 */
	public updateSettings(settings: GitHubSyncSettings): void {
		this.settings = settings;
		this.setVisibility(settings.showStatusBar);
		this.render();
	}

	/**
	 * Mark the status bar as currently syncing.
	 */
	public setSyncing(): void {
		this.currentStatus = "syncing";
		this.render();
	}

	/**
	 * Mark the status bar as having successfully synced just now.
	 */
	public setSuccess(): void {
		this.lastSyncTime = new Date();
		this.currentStatus = "success";
		this.render();
	}

	/**
	 * Mark the status bar as having failed its last sync attempt.
	 */
	public setFailed(): void {
		this.currentStatus = "failed";
		this.render();
	}

	/**
	 * Reset to the idle state (no sync has run yet this session).
	 */
	public setIdle(): void {
		this.currentStatus = "idle";
		this.render();
	}

	/**
	 * Show or hide the status bar item.
	 */
	public setVisibility(visible: boolean): void {
		if (visible) {
			this.statusBarEl.style.display = "";
		} else {
			this.statusBarEl.style.display = "none";
		}
	}

	/**
	 * Clean up the tick interval. Call this when the plugin unloads.
	 */
	public destroy(): void {
		if (this.tickInterval !== null) {
			window.clearInterval(this.tickInterval);
			this.tickInterval = null;
		}
	}

	// ─── Private helpers ────────────────────────────────────────────────────────

	private render(): void {
		this.statusBarEl.empty();

		const icon = document.createElement("span");
		icon.addClass("github-sync-icon");

		const label = document.createElement("span");
		label.addClass("github-sync-label");

		switch (this.currentStatus) {
			case "syncing":
				icon.textContent = "↻";
				icon.style.display = "inline-block";
				icon.style.animation = "github-sync-spin 1s linear infinite";
				label.textContent = " Syncing…";
				this.statusBarEl.setAttribute("aria-label", "GitHub Sync — syncing now");
				break;

			case "success":
				icon.textContent = "↕";
				icon.style.animation = "";
				label.textContent = ` Synced: ${this.formatRelativeTime(this.lastSyncTime)}`;
				this.statusBarEl.setAttribute(
					"aria-label",
					`GitHub Sync — last synced ${this.formatRelativeTime(this.lastSyncTime)}`
				);
				break;

			case "failed":
				icon.textContent = "✕";
				icon.style.animation = "";
				icon.style.color = "var(--color-red, #e05252)";
				label.textContent = " Sync failed";
				this.statusBarEl.setAttribute(
					"aria-label",
					"GitHub Sync — last sync failed, click to retry"
				);
				break;

			case "idle":
			default:
				icon.textContent = "↕";
				icon.style.animation = "";
				label.textContent = " Never synced";
				this.statusBarEl.setAttribute(
					"aria-label",
					"GitHub Sync — click to sync"
				);
				break;
		}

		this.statusBarEl.appendChild(icon);
		this.statusBarEl.appendChild(label);
		this.injectSpinKeyframes();
	}

	/**
	 * Format a date as a human-readable "X min ago" / "X hr ago" string.
	 */
	private formatRelativeTime(date: Date | null): string {
		if (!date) return "never";

		const diffMs = Date.now() - date.getTime();
		const diffSec = Math.floor(diffMs / 1000);

		if (diffSec < 60) return "just now";

		const diffMin = Math.floor(diffSec / 60);
		if (diffMin < 60) return `${diffMin} min ago`;

		const diffHr = Math.floor(diffMin / 60);
		if (diffHr < 24) return `${diffHr} hr ago`;

		const diffDay = Math.floor(diffHr / 24);
		return `${diffDay} day${diffDay !== 1 ? "s" : ""} ago`;
	}

	/**
	 * Inject a CSS keyframe animation for the spinning icon (once per session).
	 */
	private injectSpinKeyframes(): void {
		const styleId = "github-sync-spin-style";
		if (document.getElementById(styleId)) return;

		const style = document.createElement("style");
		style.id = styleId;
		style.textContent = `
			@keyframes github-sync-spin {
				from { transform: rotate(0deg); }
				to   { transform: rotate(360deg); }
			}
		`;
		document.head.appendChild(style);
	}
}
