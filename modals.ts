import { App, Modal, ButtonComponent } from "obsidian";

/**
 * Displayed when `git pull` detects one or more merge conflicts.
 * Lists every conflicted file and instructs the user on how to resolve them.
 */
export class ConflictModal extends Modal {
	private readonly conflictedFiles: string[];

	constructor(app: App, conflictedFiles: string[]) {
		super(app);
		this.conflictedFiles = conflictedFiles;
	}

	/** Build and render the modal content. */
	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		// ── Header ──────────────────────────────────────────────────────────
		contentEl.createEl("h2", {
			text: "⚠️ Merge Conflict Detected",
			cls: "github-sync-modal-title",
		});

		// ── Description ─────────────────────────────────────────────────────
		contentEl.createEl("p", {
			text: "Git was unable to automatically merge the following files. You must resolve the conflicts manually before pushing.",
			cls: "github-sync-modal-desc",
		});

		// ── Conflicted files list ────────────────────────────────────────────
		const listSection = contentEl.createDiv({ cls: "github-sync-conflict-list-section" });
		listSection.createEl("strong", { text: "Conflicted files:" });

		const list = listSection.createEl("ul", { cls: "github-sync-conflict-list" });
		for (const file of this.conflictedFiles) {
			list.createEl("li", { text: file });
		}

		// ── Resolution instructions ──────────────────────────────────────────
		const instructionsEl = contentEl.createDiv({ cls: "github-sync-instructions" });
		instructionsEl.createEl("strong", { text: "How to resolve:" });

		const steps = instructionsEl.createEl("ol", { cls: "github-sync-steps" });
		steps.createEl("li", {
			text: "Open each conflicted file listed above in Obsidian or your preferred editor.",
		});
		steps.createEl("li", {
			text: 'Look for conflict markers: <<<<<<< HEAD, =======, and >>>>>>> and decide which changes to keep.',
		});
		steps.createEl("li", {
			text: "Remove all conflict markers and save each file.",
		});
		steps.createEl("li", {
			text: 'Run "GitHub Sync: Push" from the Command Palette once all conflicts are resolved.',
		});

		// ── Buttons ──────────────────────────────────────────────────────────
		const buttonRow = contentEl.createDiv({ cls: "github-sync-button-row" });

		new ButtonComponent(buttonRow)
			.setButtonText("📋 Copy file list")
			.setCta()
			.onClick(async () => {
				const text = this.conflictedFiles.join("\n");
				await navigator.clipboard.writeText(text);
				// Briefly update the button label to give feedback
				const btn = buttonRow.querySelector("button");
				if (btn) {
					const original = btn.textContent ?? "";
					btn.textContent = "✅ Copied!";
					setTimeout(() => {
						btn.textContent = original;
					}, 1500);
				}
			});

		new ButtonComponent(buttonRow)
			.setButtonText("Close")
			.onClick(() => this.close());
	}

	/** Clean up the modal DOM on close. */
	onClose(): void {
		this.contentEl.empty();
	}
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Displays the raw output of `git status` in a scrollable pre-formatted block.
 */
export class StatusModal extends Modal {
	private readonly statusOutput: string;

	constructor(app: App, statusOutput: string) {
		super(app);
		this.statusOutput = statusOutput;
	}

	/** Build and render the modal content. */
	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		// ── Header ──────────────────────────────────────────────────────────
		contentEl.createEl("h2", {
			text: "📄 Git Status",
			cls: "github-sync-modal-title",
		});

		// ── Scrollable output ────────────────────────────────────────────────
		const pre = contentEl.createEl("pre", {
			cls: "github-sync-output-pre",
		});
		pre.setText(this.statusOutput.trim() || "(no output)");

		// ── Close button ─────────────────────────────────────────────────────
		const buttonRow = contentEl.createDiv({ cls: "github-sync-button-row" });
		new ButtonComponent(buttonRow)
			.setButtonText("Close")
			.setCta()
			.onClick(() => this.close());
	}

	/** Clean up the modal DOM on close. */
	onClose(): void {
		this.contentEl.empty();
	}
}

// ─────────────────────────────────────────────────────────────────────────────

/** Represents one parsed line from `git log --oneline`. */
interface LogEntry {
	sha: string;
	message: string;
}

/**
 * Displays the output of `git log --oneline -20` in a scrollable table.
 * Each line is parsed into a short SHA and a commit message.
 */
export class LogModal extends Modal {
	private readonly logOutput: string;

	constructor(app: App, logOutput: string) {
		super(app);
		this.logOutput = logOutput;
	}

	/**
	 * Parse the raw `git log --oneline` output into structured entries.
	 * Each line has the format: `<sha> <message>`
	 */
	private parseLogEntries(raw: string): LogEntry[] {
		return raw
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.length > 0)
			.map((line) => {
				const spaceIndex = line.indexOf(" ");
				if (spaceIndex === -1) {
					return { sha: line, message: "" };
				}
				return {
					sha: line.substring(0, spaceIndex),
					message: line.substring(spaceIndex + 1),
				};
			});
	}

	/** Build and render the modal content. */
	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		// ── Header ──────────────────────────────────────────────────────────
		contentEl.createEl("h2", {
			text: "📜 Git Log (last 20 commits)",
			cls: "github-sync-modal-title",
		});

		const entries = this.parseLogEntries(this.logOutput);

		if (entries.length === 0) {
			contentEl.createEl("p", {
				text: "No commits found in this repository.",
				cls: "github-sync-modal-desc",
			});
		} else {
			// ── Log table ────────────────────────────────────────────────────
			const tableWrapper = contentEl.createDiv({ cls: "github-sync-log-wrapper" });
			const table = tableWrapper.createEl("table", { cls: "github-sync-log-table" });

			// Table header
			const thead = table.createEl("thead");
			const headerRow = thead.createEl("tr");
			headerRow.createEl("th", { text: "SHA" });
			headerRow.createEl("th", { text: "Commit Message" });

			// Table body
			const tbody = table.createEl("tbody");
			for (const entry of entries) {
				const tr = tbody.createEl("tr");

				const shaCell = tr.createEl("td", { cls: "github-sync-log-sha" });
				shaCell.createEl("code", { text: entry.sha });

				tr.createEl("td", {
					text: entry.message,
					cls: "github-sync-log-message",
				});
			}
		}

		// ── Raw output (collapsible) ──────────────────────────────────────────
		const details = contentEl.createEl("details", { cls: "github-sync-raw-details" });
		details.createEl("summary", { text: "Show raw output" });
		const pre = details.createEl("pre", { cls: "github-sync-output-pre" });
		pre.setText(this.logOutput.trim() || "(no output)");

		// ── Close button ─────────────────────────────────────────────────────
		const buttonRow = contentEl.createDiv({ cls: "github-sync-button-row" });
		new ButtonComponent(buttonRow)
			.setButtonText("Close")
			.setCta()
			.onClick(() => this.close());
	}

	/** Clean up the modal DOM on close. */
	onClose(): void {
		this.contentEl.empty();
	}
}
