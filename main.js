/*
 * 快速跳转（quick-jump）
 *
 * 一个面板跳到库里任意位置：模糊匹配文件 / 标题，浏览文件夹；
 * 空输入时列出置顶（文件 / 文件夹）与最近打开的文件，可随手置顶。
 * 纯 CommonJS，无需构建。界面中英双语：Obsidian 设成中文时显示中文，其它语言一律英文。
 *
 * 模块顺序
 *   0 界面语言     1 设置默认值   2 排除规则与缓存   3 文件匹配   4 置顶
 *   5 跳转面板     6 设置面板     7 插件主体
 */

"use strict";

const {
	Plugin,
	PluginSettingTab,
	Setting,
	SuggestModal,
	Notice,
	TFile,
	TFolder,
	normalizePath,
	prepareFuzzySearch,
	setIcon,
	getLanguage,
} = require("obsidian");

/* ==================================================================== *
 * 0 界面语言
 *   getLanguage() 是 1.8.7 起的公开 API；更早的版本退回 i18next / moment 的语言。
 *   界面文字一律写成 tr("中文", "English")，两种语言放在一起，改的时候一起改。
 * ==================================================================== */

const LANG = (() => {
	try {
		const l =
			(typeof getLanguage === "function" && getLanguage()) ||
			(window.i18next && window.i18next.language) ||
			(window.moment && window.moment.locale()) ||
			"en";
		return String(l).toLowerCase().startsWith("zh") ? "zh" : "en";
	} catch {
		return "en";
	}
})();

const tr = (zh, en) => (LANG === "zh" ? zh : en);

/* ==================================================================== *
 * 1 设置默认值
 * ==================================================================== */

const DEFAULT_SETTINGS = {
	matchScope: "alias", // name | alias | heading：匹配时查到哪一层
	maxResults: 8, // 候选文件数量上限
	pinnedFiles: [], // 空输入时置顶的文件 / 文件夹路径，按顺序排列（键名沿用旧版，2026-10-15 起也收文件夹）
	showRibbon: true,
};

const MAX_RESULTS_CAP = 50;
const RECENT_COUNT = 8;

const errText = (e) => (e && e.message ? e.message : String(e));

/* ==================================================================== *
 * 2 Obsidian「排除的文件」与库结构缓存
 *   设置 → 文件与链接 → 排除的文件 里的路径不出现在候选里。
 *   置顶文件不受影响（用户亲手钉的）。
 * ==================================================================== */

let vaultVersion = 0;
let folderCache = null;
const searchMemo = new Map();
const SEARCH_MEMO_CAP = 24;

function bumpVault() {
	vaultVersion++;
	folderCache = null;
	searchMemo.clear();
}

function ignoreRaw(app) {
	try {
		const v = typeof app.vault.getConfig === "function" ? app.vault.getConfig("userIgnoreFilters") : null;
		return Array.isArray(v) ? v : [];
	} catch {
		return [];
	}
}

const ignoreKey = (app) => ignoreRaw(app).join("\n");

function isIgnored(app, path) {
	const p = String(path || "");
	if (!p) return false;
	const mc = app.metadataCache;
	if (mc && typeof mc.isUserIgnored === "function") {
		try {
			return mc.isUserIgnored(p);
		} catch {
			/* 落到下面的兜底 */
		}
	}
	const lower = p.toLowerCase();
	for (const item of ignoreRaw(app)) {
		const s = String(item || "").trim();
		if (!s) continue;
		const m = s.match(/^\/(.*)\/([a-z]*)$/i);
		if (m) {
			try {
				if (new RegExp(m[1], m[2]).test(p)) return true;
			} catch {
				/* 写坏的正则忽略 */
			}
			continue;
		}
		const prefix = s.replace(/^\/+|\/+$/g, "").toLowerCase();
		if (lower === prefix || lower.startsWith(prefix + "/")) return true;
	}
	return false;
}

const keepVisible = (app) => (f) => !!f && !isIgnored(app, f.path);

/* ==================================================================== *
 * 3 文件匹配
 *   分层：文件名 > 别名 > 路径 > 标题。先比层级再比分数，
 *   避免「搜 主页 却先跳出某篇里有 ## 主页 的笔记」。
 * ==================================================================== */

const MATCH_TIER = { name: 3, alias: 2, path: 1, heading: 0 };
const MATCH_LABEL = {
	alias: tr("别名匹配", "alias match"),
	heading: tr("标题匹配", "heading match"),
	path: tr("路径匹配", "path match"),
};

function bestOf(list, toText, fuzzy) {
	let best = null;
	for (const item of list) {
		const r = fuzzy(toText(item));
		if (r && (!best || r.score > best.score)) best = { score: r.score, item };
	}
	return best;
}

const aliasesOf = (cache) => {
	const raw = cache && cache.frontmatter ? cache.frontmatter.aliases : null;
	if (raw == null) return [];
	return Array.isArray(raw) ? raw : [raw];
};

function searchFilesRaw(app, q, scope) {
	const useAlias = scope !== "name";
	const useHeading = scope === "heading";
	const fuzzy = prepareFuzzySearch(q);
	const hits = [];
	let headingBudget = 1500; // 标题扫描总量上限，避免大库卡顿

	for (const f of app.vault.getFiles()) {
		if (isIgnored(app, f.path)) continue;

		const byName = fuzzy(f.basename);
		if (byName) {
			hits.push({ file: f, via: "name", detail: "", heading: null, tier: MATCH_TIER.name, score: byName.score });
			continue;
		}

		const cache = (useAlias || useHeading) && f.extension === "md" ? app.metadataCache.getCache(f.path) : null;

		if (cache && useAlias) {
			const best = bestOf(aliasesOf(cache), String, fuzzy);
			if (best) {
				hits.push({
					file: f,
					via: "alias",
					detail: String(best.item),
					heading: null,
					tier: MATCH_TIER.alias,
					score: best.score,
				});
				continue;
			}
		}

		const byPath = fuzzy(f.path);
		if (byPath) {
			hits.push({ file: f, via: "path", detail: "", heading: null, tier: MATCH_TIER.path, score: byPath.score });
			continue;
		}

		if (cache && useHeading && cache.headings && headingBudget > 0) {
			const budgeted = cache.headings.slice(0, headingBudget);
			headingBudget -= budgeted.length;
			const best = bestOf(budgeted, (h) => h.heading, fuzzy);
			if (best) {
				const h = best.item;
				hits.push({
					file: f,
					via: "heading",
					detail: h.heading,
					tier: MATCH_TIER.heading,
					score: best.score,
					heading: { text: h.heading, line: h.position ? h.position.start.line : null },
				});
			}
		}
	}

	hits.sort((a, b) => b.tier - a.tier || b.score - a.score || a.file.path.localeCompare(b.file.path));
	return hits.slice(0, MAX_RESULTS_CAP);
}

/** @returns {[{file, via, detail, heading, tier, score}]} */
function searchFiles(app, query, limit, scope) {
	const q = String(query || "").trim();
	if (!q) return [];
	const key = vaultVersion + "\u0000" + ignoreKey(app) + "\u0000" + (scope || "") + "\u0000" + q;
	let all = searchMemo.get(key);
	if (!all) {
		all = searchFilesRaw(app, q, scope);
		if (searchMemo.size >= SEARCH_MEMO_CAP) searchMemo.clear();
		searchMemo.set(key, all);
	}
	return all.slice(0, limit || 8);
}

function allFolders(app) {
	const key = ignoreKey(app);
	if (folderCache && folderCache.version === vaultVersion && folderCache.key === key) return folderCache.list;
	const list = app.vault
		.getAllLoadedFiles()
		.filter((f) => f instanceof TFolder && f.path !== "/" && !isIgnored(app, f.path));
	folderCache = { version: vaultVersion, key, list };
	return list;
}

function matchFolders(app, query, limit) {
	const q = String(query || "").trim();
	if (!q) return [];
	const exact = app.vault.getAbstractFileByPath(normalizePath(q));
	const fuzzy = prepareFuzzySearch(q);
	const scored = [];
	for (const fo of allFolders(app)) {
		if (exact && fo === exact) continue;
		const r = fuzzy(fo.name) || fuzzy(fo.path);
		if (r) scored.push({ fo, score: r.score });
	}
	scored.sort((a, b) => b.score - a.score || a.fo.path.localeCompare(b.fo.path));
	const out = exact instanceof TFolder ? [exact] : [];
	return out.concat(scored.map((s) => s.fo)).slice(0, limit);
}

function listFolderChildren(app, folderPath, query) {
	const fo = folderPath ? app.vault.getAbstractFileByPath(normalizePath(folderPath)) : app.vault.getRoot();
	if (!(fo instanceof TFolder)) return null;
	const q = String(query || "").trim();
	const fuzzy = q ? prepareFuzzySearch(q) : null;
	const visible = fo.children.filter(keepVisible(app));
	const subs = visible.filter((c) => c instanceof TFolder && (!fuzzy || fuzzy(c.name)));
	const files = visible.filter((c) => c instanceof TFile && (!fuzzy || fuzzy(c.name)));
	subs.sort((a, b) => a.name.localeCompare(b.name));
	files.sort((a, b) => a.basename.localeCompare(b.basename));
	return { folder: fo, subs, files };
}

/** 最近打开且仍存在的文件，跳过 exclude 里的路径 */
function recentFiles(app, exclude, cap) {
	const out = [];
	for (const path of app.workspace.getLastOpenFiles() || []) {
		if (exclude.has(path) || isIgnored(app, path)) continue;
		const f = app.vault.getAbstractFileByPath(path);
		if (f instanceof TFile) out.push(f);
		if (out.length >= cap) break;
	}
	return out;
}

const openFile = (app, file) => app.workspace.getLeaf(false).openFile(file);

/* ==================================================================== *
 * 4 置顶
 * ==================================================================== */

const pinnedPathsOf = (plugin) => (Array.isArray(plugin.settings.pinnedFiles) ? plugin.settings.pinnedFiles : []);
const isPinned = (plugin, path) => pinnedPathsOf(plugin).indexOf(path) !== -1;
const isPinnable = (f) => f instanceof TFile || (f instanceof TFolder && f.path !== "/");

/** 文件 / 文件夹改名或移动后，置顶路径跟着改（文件夹改名时，里面被置顶的东西也一起改） */
function renamePins(plugin, newPath, oldPath) {
	let changed = false;
	const list = pinnedPathsOf(plugin).map((p) => {
		if (p === oldPath) {
			changed = true;
			return newPath;
		}
		if (p.startsWith(oldPath + "/")) {
			changed = true;
			return newPath + p.slice(oldPath.length);
		}
		return p;
	});
	if (!changed) return;
	plugin.settings.pinnedFiles = Array.from(new Set(list));
	plugin.saveSettings();
}

/** 切换置顶并落盘 @returns {boolean} true = 切换后处于置顶 */
function togglePin(plugin, path) {
	const list = pinnedPathsOf(plugin).slice();
	const i = list.indexOf(path);
	if (i === -1) list.push(path);
	else list.splice(i, 1);
	plugin.settings.pinnedFiles = Array.from(new Set(list));
	plugin.saveSettings();
	return i === -1;
}

/** 调整置顶顺序，delta = -1 上移 / +1 下移 */
function movePin(plugin, path, delta) {
	const list = pinnedPathsOf(plugin).slice();
	const i = list.indexOf(path);
	const j = i + delta;
	if (i === -1 || j < 0 || j >= list.length) return false;
	list.splice(j, 0, list.splice(i, 1)[0]);
	plugin.settings.pinnedFiles = list;
	plugin.saveSettings();
	return true;
}

/* ==================================================================== *
 * 5 跳转面板
 *   候选项结构：{ icon, title, subtitle, run?, reopen?, pinPath?, pinToggle? }
 *     run      选中后执行
 *     reopen   选中后以新状态重开面板（进入文件夹 / 置顶管理）
 *     pinPath  行右侧显示图钉，Mod+P 可切换
 *     pinToggle 置顶管理里的条目，选中即切换置顶
 * ==================================================================== */

const hint = (title, subtitle, icon) => ({ icon: icon || "⌨️", title, subtitle: subtitle || "", run: () => {} });

function itemOpenFile(app, f, hit) {
	const label = hit && MATCH_LABEL[hit.via];
	const why = label ? "  ·  " + label + (hit.detail ? tr("：", ": ") + hit.detail : "") : "";
	return { icon: "📄", title: f.basename, subtitle: f.path + why, pinPath: f.path, run: () => openFile(app, f) };
}

function itemOpenHeading(app, file, heading) {
	return {
		icon: "🔖",
		title: file.basename + " › " + heading.text,
		subtitle:
			file.path +
			"  ·  " +
			tr(
				"第 " + (heading.line == null ? "?" : heading.line + 1) + " 行",
				"line " + (heading.line == null ? "?" : heading.line + 1),
			),
		run: () => app.workspace.openLinkText(file.path + "#" + heading.text, "", false),
	};
}

const itemFolder = (fo, title) => ({
	icon: "📂",
	title: title || fo.path + "/",
	subtitle: tr("浏览其中 " + fo.children.length + " 项", "Browse " + fo.children.length + " items"),
	pinPath: fo.path,
	reopen: { scope: fo.path },
});

class JumpModal extends SuggestModal {
	/** @param {{scope?: string, pinPick?: boolean, initial?: string, onDone?: Function}} opts */
	constructor(app, plugin, opts) {
		super(app);
		const o = opts || {};
		this.plugin = plugin;
		this.browseScope = o.scope != null ? o.scope : null; // "" = 库根目录
		this.pinPick = !!o.pinPick;
		this.initial = o.initial || "";
		this.onDone = typeof o.onDone === "function" ? o.onDone : null;
		this.limit = MAX_RESULTS_CAP + 10;

		if (this.pinPick) {
			this.setPlaceholder(
				tr(
					"置顶管理：输入关键词找文件 · ↵ 切换置顶 · esc 退出",
					"Manage pins: type to find a file · ↵ toggle pin · esc to exit",
				),
			);
			this.setInstructions([
				{ command: "↵", purpose: tr("置顶 / 取消置顶", "pin / unpin") },
				{ command: "esc", purpose: tr("退出置顶管理", "leave pin manager") },
			]);
		} else if (this.browseScope != null) {
			this.setPlaceholder(
				tr(
					"在「" + (this.browseScope || "库根目录") + "」内筛选 · 选子文件夹继续深入",
					"Filter inside " + (this.browseScope || "vault root") + " · pick a subfolder to go deeper",
				),
			);
			this.setInstructions([
				{ command: "↑↓", purpose: tr("选择", "navigate") },
				{ command: "↵", purpose: tr("打开 / 进入", "open / enter") },
				{ command: "esc", purpose: tr("关闭", "close") },
			]);
		} else {
			this.setPlaceholder(tr("跳转到文件、标题或文件夹…", "Jump to a file, heading or folder…"));
			this.setInstructions([
				{ command: "↑↓", purpose: tr("选择", "navigate") },
				{ command: "↵", purpose: tr("跳转", "jump") },
				{ command: "⌘/Ctrl+P", purpose: tr("置顶 / 取消置顶（文件或文件夹）", "pin / unpin (file or folder)") },
				{ command: "esc", purpose: tr("关闭", "close") },
			]);
		}

		// 高亮某条后按 Mod+P 直接切换置顶，不必先执行它；不同版本大小写处理不同，两种都注册
		for (const key of ["p", "P"]) {
			this.scope.register(["Mod"], key, (evt) => {
				evt.preventDefault();
				this.togglePinOnSelection();
				return false;
			});
		}
	}

	onOpen() {
		super.onOpen();
		if (this.initial) {
			this.inputEl.value = this.initial;
			this.inputEl.select();
		}
		this.inputEl.trigger("input");
	}

	onClose() {
		super.onClose();
		if (this.onDone) {
			try {
				this.onDone();
			} catch (e) {
				console.error("[quick-jump] onDone", e);
			}
		}
	}

	reopenWith(o) {
		const app = this.app;
		const plugin = this.plugin;
		window.setTimeout(() => new JumpModal(app, plugin, o).open(), 0);
	}

	/** 原地重算候选（置顶状态变了要立刻反映） */
	refreshList() {
		this.inputEl.trigger("input");
	}

	/** chooser 是 Obsidian 内部属性，取不到就提示 */
	togglePinOnSelection() {
		let path = null;
		try {
			const chooser = this.chooser;
			const item = chooser && Array.isArray(chooser.values) ? chooser.values[chooser.selectedItem] : null;
			path = item ? item.pinPath || item.pinToggle || null : null;
		} catch (e) {
			console.error("[quick-jump] togglePinOnSelection", e);
		}
		if (!path) {
			new Notice(tr("这一条不能置顶：只有文件和文件夹能置顶", "Only files and folders can be pinned"));
			return;
		}
		new Notice(togglePin(this.plugin, path) ? tr("已置顶", "Pinned") : tr("已取消置顶", "Unpinned"));
		this.refreshList();
	}

	getSuggestions(query) {
		try {
			const q = String(query || "").trim();
			if (this.pinPick) return this.pinItems(q);
			if (this.browseScope != null) return this.browseItems(q);
			if (!q) return this.emptyItems();
			return this.searchItems(q);
		} catch (e) {
			console.error("[quick-jump] getSuggestions", e);
			return [hint(tr("面板出错：", "Panel error: ") + errText(e), "", "⚠")];
		}
	}

	/* ---- 空输入：置顶 + 最近 ---- */
	emptyItems() {
		const app = this.app;
		const pinnedPaths = pinnedPathsOf(this.plugin);
		const toItem = (icon, tag) => (f) => ({
			icon,
			title: f.basename,
			subtitle: tag + " · " + f.path,
			pinPath: f.path,
			run: () => openFile(app, f),
		});
		// 置顶的文件夹：选中即进入浏览
		const toFolderItem = (fo) => ({
			icon: "📂",
			title: fo.name + "/",
			subtitle: tr("置顶文件夹", "Pinned folder") + " · " + fo.path,
			pinPath: fo.path,
			reopen: { scope: fo.path },
		});
		const pinned = pinnedPaths
			.map((p) => app.vault.getAbstractFileByPath(p))
			.filter(isPinnable)
			.map((f) => (f instanceof TFolder ? toFolderItem(f) : toItem("📌", tr("置顶", "Pinned"))(f)));
		const recents = recentFiles(app, new Set(pinnedPaths), RECENT_COUNT).map(toItem("🕘", tr("最近", "Recent")));
		const list = pinned.concat(recents);
		if (!list.length)
			list.push(hint(tr("输入文件名、标题或文件夹…", "Type a file name, heading or folder…"), "", "🔍"));
		list.push({
			icon: "📂",
			title: tr("浏览库根目录…", "Browse the vault root…"),
			subtitle: tr("逐层进入文件夹找文件", "Walk down folder by folder"),
			reopen: { scope: "" },
		});
		list.push({
			icon: "📌",
			title: tr("管理置顶…", "Manage pins…"),
			subtitle:
				(pinned.length ? tr("已置顶 " + pinned.length + " 个 · ", pinned.length + " pinned · ") : "") +
				tr(
					"搜索全库文件 / 文件夹置顶，或取消已有置顶",
					"Search any file or folder to pin, or unpin existing ones",
				),
			reopen: { pinPick: true },
		});
		return list;
	}

	/* ---- 输入关键词：文件 / 标题 / 文件夹 ---- */
	searchItems(q) {
		const app = this.app;
		const s = this.plugin.settings;
		const items = searchFiles(app, q, s.maxResults, s.matchScope).map((hit) =>
			hit.via === "heading" && hit.heading
				? itemOpenHeading(app, hit.file, hit.heading)
				: itemOpenFile(app, hit.file, hit),
		);
		for (const fo of matchFolders(app, q, 3)) items.push(itemFolder(fo));
		if (!items.length)
			items.push(hint(tr("没有匹配：", "No match: ") + q, tr("换个关键词试试", "Try another keyword"), "🔍"));
		return items;
	}

	/* ---- 文件夹浏览 ---- */
	browseItems(q) {
		const app = this.app;
		const listed = listFolderChildren(app, this.browseScope, q);
		if (!listed)
			return [
				hint(
					tr("文件夹不存在：", "Folder not found: ") + this.browseScope,
					tr("按 esc 退出", "Press esc to exit"),
					"📂",
				),
			];

		const out = listed.subs.map((sub) => itemFolder(sub, sub.name + "/"));
		out.push(...listed.files.map((f) => itemOpenFile(app, f)));
		if (!out.length)
			out.push(
				hint(
					q ? tr("无匹配项", "No match") : tr("空文件夹", "Empty folder"),
					this.browseScope || tr("库根目录", "Vault root"),
					"📂",
				),
			);

		if (this.browseScope) {
			const parent = listed.folder.parent;
			const parentPath = parent && parent.path !== "/" ? parent.path : "";
			out.push({
				icon: "⬆",
				title: parentPath ? tr("返回上级：", "Up to: ") + parentPath : tr("返回库根目录", "Back to vault root"),
				subtitle: "",
				reopen: { scope: parentPath },
			});
		}
		return out;
	}

	/* ---- 置顶管理：选中即切换，输入关键词可置顶库里任意文件 / 文件夹 ---- */
	pinItems(q) {
		const app = this.app;
		const plugin = this.plugin;
		const items = [];
		const seen = new Set();
		const toggleItem = (f) => {
			seen.add(f.path);
			const on = isPinned(plugin, f.path);
			const folder = f instanceof TFolder;
			return {
				icon: on ? "📌" : folder ? "📂" : "📄",
				title:
					(on ? tr("取消置顶：", "Unpin: ") : tr("置顶：", "Pin: ")) + (folder ? f.name + "/" : f.basename),
				subtitle: f.path + (folder ? "  ·  " + tr("文件夹", "folder") : ""),
				pinToggle: f.path,
			};
		};

		if (!q) {
			// 先摆已置顶的（含失效条目，便于清理），再摆最近打开的
			pinnedPathsOf(plugin).forEach((p) => {
				const f = app.vault.getAbstractFileByPath(p);
				if (isPinnable(f)) {
					items.push(toggleItem(f));
					return;
				}
				seen.add(p);
				items.push({
					icon: "⚠",
					title: tr("清除失效置顶：", "Remove missing pin: ") + p.split("/").pop(),
					subtitle: p + tr("（已不存在）", " (no longer exists)"),
					pinToggle: p,
				});
			});
			recentFiles(app, seen, RECENT_COUNT).forEach((f) => items.push(toggleItem(f)));
			items.push(
				hint(
					tr("输入关键词可置顶库里任意文件或文件夹", "Type to pin any file or folder in the vault"),
					tr("上面是已置顶与最近打开 · esc 退出", "Above: pinned and recently opened · esc to exit"),
					"🔍",
				),
			);
			return items;
		}

		// 文件不查标题层，匹配范围压回文件层；文件夹排在文件后面
		const scope = plugin.settings.matchScope === "heading" ? "alias" : plugin.settings.matchScope;
		for (const hit of searchFiles(app, q, plugin.settings.maxResults, scope)) {
			if (!seen.has(hit.file.path)) items.push(toggleItem(hit.file));
		}
		for (const fo of matchFolders(app, q, 5)) {
			if (!seen.has(fo.path)) items.push(toggleItem(fo));
		}
		if (!items.length)
			items.push(
				hint(
					tr("没有匹配的文件或文件夹：", "No matching file or folder: ") + q,
					tr("换个关键词 · esc 退出", "Try another keyword · esc to exit"),
					"📌",
				),
			);
		return items;
	}

	renderSuggestion(item, el) {
		el.addClass("qj--suggestion");
		const row = el.createDiv({ cls: "qj--row" });
		row.createSpan({ cls: "qj--icon", text: item.icon || "•" });
		const text = row.createDiv({ cls: "qj--text" });
		text.createDiv({ cls: "qj--title", text: item.title });
		if (item.subtitle) text.createDiv({ cls: "qj--subtitle", text: item.subtitle });
		if (item.pinPath) this.renderPinButton(row, item.pinPath);
	}

	/** 行右侧图钉：只切换置顶，不触发这一行本身 */
	renderPinButton(row, path) {
		const on = isPinned(this.plugin, path);
		const btn = row.createEl("button", { cls: "qj--pin" + (on ? " is-on" : "") });
		setIcon(btn, on ? "pin-off" : "pin");
		btn.setAttr("aria-label", on ? tr("取消置顶", "Unpin") : tr("置顶", "Pin"));
		const stop = (e) => {
			e.preventDefault();
			e.stopPropagation();
		};
		btn.addEventListener("mousedown", stop);
		btn.addEventListener("click", (e) => {
			stop(e);
			new Notice(togglePin(this.plugin, path) ? tr("已置顶", "Pinned") : tr("已取消置顶", "Unpinned"));
			this.refreshList();
		});
	}

	onChooseSuggestion(item) {
		if (!item) return;
		if (item.reopen) {
			this.reopenWith(Object.assign({ onDone: this.onDone }, item.reopen));
			return;
		}
		if (item.pinToggle) {
			new Notice(togglePin(this.plugin, item.pinToggle) ? tr("已置顶", "Pinned") : tr("已取消置顶", "Unpinned"));
			// 留在置顶管理里连续操作
			this.reopenWith({ pinPick: true, initial: this.inputEl.value, onDone: this.onDone });
			return;
		}
		if (typeof item.run === "function") {
			Promise.resolve(item.run()).catch((e) => {
				console.error("[quick-jump]", e);
				new Notice(tr("跳转失败：", "Could not open: ") + errText(e));
			});
		}
	}
}

/* ==================================================================== *
 * 6 设置面板
 * ==================================================================== */

class JumpSettingTab extends PluginSettingTab {
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	set(key, value) {
		this.plugin.settings[key] = value;
		this.plugin.saveSettings();
	}

	display() {
		const root = this.containerEl;
		const s = this.plugin.settings;
		root.empty();

		new Setting(root)
			.setName(tr("匹配范围", "Match scope"))
			.setDesc(
				tr(
					"查找时比对到哪一层。开到「+ 标题」后，命中笔记内标题的候选会直接跳到那一行。",
					"What to match against. With headings included, a result that matches a heading jumps straight to that line.",
				),
			)
			.addDropdown((d) =>
				d
					.addOption("name", tr("仅文件名和路径", "File name and path only"))
					.addOption("alias", tr("文件名 + 别名", "File name + aliases"))
					.addOption("heading", tr("文件名 + 别名 + 标题", "File name + aliases + headings"))
					.setValue(s.matchScope)
					.onChange((v) => this.set("matchScope", v)),
			);

		new Setting(root)
			.setName(tr("候选数量", "Number of results"))
			.setDesc(tr("匹配文件时最多列出多少条（1–50）。", "Maximum number of matching files to list (1–50)."))
			.addSlider((sl) =>
				sl
					.setLimits(1, MAX_RESULTS_CAP, 1)
					.setValue(s.maxResults)
					.setDynamicTooltip()
					.onChange((v) => this.set("maxResults", v)),
			);

		new Setting(root)
			.setName(tr("显示侧边栏图标", "Show ribbon icon"))
			.setDesc(
				tr(
					"关闭后仍可用命令面板或快捷键唤起。修改后需重新启用插件生效。",
					"You can still open the panel from the command palette or a hotkey. Re-enable the plugin to apply.",
				),
			)
			.addToggle((t) => t.setValue(s.showRibbon).onChange((v) => this.set("showRibbon", v)));

		new Setting(root)
			.setName(tr("置顶文件 / 文件夹", "Pinned files and folders"))
			.setDesc(
				tr(
					"面板空输入时排在最前，顺序即下表顺序；置顶的文件夹选中后直接进入浏览。也可以在面板里点行右侧的图钉、按 ⌘/Ctrl+P，或选「管理置顶…」。",
					"Listed first when the panel input is empty, in this order; choosing a pinned folder opens it for browsing. You can also click the pin on the right of a row, press ⌘/Ctrl+P, or pick “Manage pins…” in the panel.",
				),
			)
			.setHeading();
		this.renderPinned(root);
	}

	renderPinned(parent) {
		const list = parent.createDiv({ cls: "qjset--Pins" });
		const paths = pinnedPathsOf(this.plugin);
		if (!paths.length)
			list.createDiv({ cls: "qjset--Empty", text: tr("还没有置顶文件或文件夹", "Nothing pinned yet") });

		paths.forEach((path, index) => {
			const file = this.app.vault.getAbstractFileByPath(path);
			const ok = isPinnable(file);
			const folder = file instanceof TFolder;
			const row = list.createDiv({ cls: "qjset--PinRow" + (ok ? "" : " is-missing") });
			setIcon(row.createSpan({ cls: "qjset--PinIcon" }), !ok ? "file-x" : folder ? "folder" : "file-text");
			const text = row.createDiv({ cls: "qjset--PinText" });
			text.createDiv({
				cls: "qjset--PinName",
				text: !ok ? path.split("/").pop() : folder ? file.name + "/" : file.basename,
			});
			text.createDiv({
				cls: "qjset--PinPath",
				text: ok ? path : path + tr("（已不存在）", " (no longer exists)"),
			});

			const button = (icon, label, cls, disabled, onClick) => {
				const btn = row.createEl("button", { cls: "qjset--Btn " + cls });
				setIcon(btn, icon);
				btn.setAttr("aria-label", label);
				btn.disabled = disabled;
				btn.onclick = onClick;
			};
			button("arrow-up", tr("上移", "Move up"), "", index === 0, () => {
				if (movePin(this.plugin, path, -1)) this.display();
			});
			button("arrow-down", tr("下移", "Move down"), "", index === paths.length - 1, () => {
				if (movePin(this.plugin, path, 1)) this.display();
			});
			button("x", tr("取消置顶", "Unpin"), "is-danger", false, () => {
				this.plugin.settings.pinnedFiles = paths.filter((p) => p !== path);
				this.plugin.saveSettings();
				this.display();
			});
		});

		const add = parent.createEl("button", {
			cls: "qjset--Add",
			text: tr("＋ 添加置顶文件 / 文件夹…", "+ Pin a file or folder…"),
		});
		add.onclick = () =>
			new JumpModal(this.app, this.plugin, { pinPick: true, onDone: () => this.display() }).open();
	}
}

/* ==================================================================== *
 * 7 插件主体
 * ==================================================================== */

class QuickJumpPlugin extends Plugin {
	async onload() {
		await this.loadSettings();
		this.addSettingTab(new JumpSettingTab(this.app, this));

		// 命令 id 不变（快捷键绑定按 id 存）；名字不重复插件名，命令面板会自动加「快速跳转:」前缀
		this.addCommand({ id: "open", name: tr("打开跳转面板", "Open jump panel"), callback: () => this.openPanel() });
		if (this.settings.showRibbon)
			this.addRibbonIcon("rocket", tr("快速跳转", "Quick Jump"), () => this.openPanel());

		// 文件夹列表与匹配结果按库版本缓存，库变动时失效
		bumpVault();
		for (const evt of ["create", "delete", "rename"]) this.registerEvent(this.app.vault.on(evt, bumpVault));
		this.registerEvent(this.app.metadataCache.on("changed", bumpVault));
		this.registerEvent(this.app.vault.on("rename", (f, oldPath) => renamePins(this, f.path, oldPath)));
	}

	onunload() {
		bumpVault();
	}

	openPanel(opts) {
		new JumpModal(this.app, this, opts || {}).open();
	}

	async loadSettings() {
		const loaded = (await this.loadData()) || {};
		const s = Object.assign({}, DEFAULT_SETTINGS, loaded);
		s.pinnedFiles = Array.isArray(loaded.pinnedFiles)
			? Array.from(new Set(loaded.pinnedFiles.filter((p) => typeof p === "string" && p)))
			: [];
		if (["name", "alias", "heading"].indexOf(s.matchScope) === -1) s.matchScope = DEFAULT_SETTINGS.matchScope;
		const max = Math.round(Number(s.maxResults));
		s.maxResults = Number.isFinite(max) ? Math.min(MAX_RESULTS_CAP, Math.max(1, max)) : DEFAULT_SETTINGS.maxResults;
		this.settings = s;
	}

	async saveSettings() {
		try {
			await this.saveData(this.settings);
		} catch (e) {
			console.error("[quick-jump] saveSettings", e);
			new Notice(tr("设置保存失败：", "Could not save settings: ") + errText(e));
		}
	}
}

module.exports = QuickJumpPlugin;
