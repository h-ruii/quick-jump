# Quick Jump

[中文说明](README.zh-CN.md)

One panel to jump anywhere in your vault: files, headings and folders.

![Searching "plan": file names first, then path matches, headings and folders](https://raw.githubusercontent.com/h-ruii/quick-jump/main/docs/search.png)

## Features

- **Fuzzy search with sensible ranking.** Matches are ranked by *where* they match: file name first, then aliases, then path, then headings. Searching `home` shows the note called “Home” before a note that merely contains a `## Home` heading.
- **Jump to headings.** With heading matching on, choosing a heading result opens the note at that line.
- **Browse folders.** Folder results open a folder view: filter its contents, step into subfolders, or go back up.
- **Pinned and recent items.** With an empty input the panel lists your pinned files and folders first, then recently opened files.
- **Pin anything quickly.** Click the pin on the right of a row, press <kbd>⌘/Ctrl</kbd>+<kbd>P</kbd> on the highlighted row, or use *Manage pins…* to search the whole vault. Pins follow files and folders when they are renamed or moved.
- **Respects “Excluded files”** (Settings → Files and links): excluded paths never show up in results.
- **English and Chinese interface**, following Obsidian's language setting.

![Empty input: pinned files and folders, then recent files](https://raw.githubusercontent.com/h-ruii/quick-jump/main/docs/pinned-and-recent.png)

## Usage

Run the command **Quick Jump: Open jump panel** (assign it a hotkey in Settings → Hotkeys), or click the rocket icon in the ribbon.

| Key | Action |
| --- | --- |
| <kbd>↑</kbd> <kbd>↓</kbd> | Navigate |
| <kbd>↵</kbd> | Open the file / heading, or enter the folder |
| <kbd>⌘/Ctrl</kbd>+<kbd>P</kbd> | Pin or unpin the highlighted file or folder |
| <kbd>Esc</kbd> | Close |

## Settings

| Setting | Description |
| --- | --- |
| Match scope | File name and path only · + aliases · + aliases and headings |
| Number of results | Maximum number of matching files to list (1–50) |
| Show ribbon icon | Re-enable the plugin after changing this |
| Pinned files and folders | Reorder or remove pins; add new ones with *Pin a file or folder…* |

## Installation

Until the plugin is available in Community plugins: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/h-ruii/quick-jump/releases/latest) into `<your vault>/.obsidian/plugins/quick-jump/`, then enable *Quick Jump* in Settings → Community plugins.

## Notes

- Highlight-and-pin with <kbd>⌘/Ctrl</kbd>+<kbd>P</kbd> reads the panel's highlighted row through an internal Obsidian property. If a future Obsidian version changes it, the shortcut shows a notice instead of pinning; the pin button and *Manage pins…* keep working.
- The plugin never modifies your notes. Its only data is the settings file of the plugin itself.

## Development

Plain CommonJS, no build step: `main.js` is the source. Formatting: Prettier with tabs, print width 120.

Developed by h-ruii with the help of Claude (Anthropic's AI assistant).

## License

[MIT](LICENSE)
