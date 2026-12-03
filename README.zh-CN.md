# Quick Jump（快速跳转）

[English](README.md)

一个面板跳到库里任意位置：文件、标题、文件夹。

![搜索 plan：文件名匹配在前，其次是路径、标题和文件夹](https://raw.githubusercontent.com/h-ruii/quick-jump/main/docs/search.png)

## 功能

- **模糊匹配，按匹配位置排序**：文件名优先，其次别名、路径，最后是笔记里的标题。搜「主页」时，名叫「主页」的笔记排在只含 `## 主页` 标题的笔记前面。
- **直接跳到标题**：开启标题匹配后，选中标题候选会打开笔记并跳到那一行。
- **逐层浏览文件夹**：选中文件夹进入浏览，可以在里面筛选、进入子文件夹、返回上级。
- **置顶与最近**：输入框为空时，先列出置顶的文件 / 文件夹，再列出最近打开的文件。
- **随手置顶**：点行右侧的图钉、在高亮的行上按 <kbd>⌘/Ctrl</kbd>+<kbd>P</kbd>，或者用「管理置顶…」搜全库。文件或文件夹改名、移动后，置顶会跟着走。
- **遵守「排除的文件」**（设置 → 文件与链接）：被排除的路径不会出现在候选里。
- **中英双语界面**，跟随 Obsidian 的语言设置。

![输入框为空时：置顶的文件 / 文件夹，然后是最近打开的文件](https://raw.githubusercontent.com/h-ruii/quick-jump/main/docs/pinned-and-recent.png)

## 用法

执行命令 **Quick Jump: 打开跳转面板**（可以在 设置 → 快捷键 里绑定），或点侧边栏的火箭图标。

| 按键 | 作用 |
| --- | --- |
| <kbd>↑</kbd> <kbd>↓</kbd> | 选择 |
| <kbd>↵</kbd> | 打开文件 / 标题，或进入文件夹 |
| <kbd>⌘/Ctrl</kbd>+<kbd>P</kbd> | 置顶 / 取消置顶高亮的文件或文件夹 |
| <kbd>Esc</kbd> | 关闭 |

## 设置

| 设置项 | 说明 |
| --- | --- |
| 匹配范围 | 仅文件名和路径 · + 别名 · + 别名和标题 |
| 候选数量 | 匹配文件时最多列出多少条（1–50） |
| 显示侧边栏图标 | 修改后需重新启用插件 |
| 置顶文件 / 文件夹 | 调整顺序、取消置顶；用「＋ 添加置顶文件 / 文件夹…」新增 |

## 安装

上架社区插件之前：从 [最新发布](https://github.com/h-ruii/quick-jump/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css`，放进 `<你的库>/.obsidian/plugins/quick-jump/`，然后在 设置 → 第三方插件 里启用 *Quick Jump*。

## 说明

- 高亮后按 <kbd>⌘/Ctrl</kbd>+<kbd>P</kbd> 置顶，读取高亮行用的是 Obsidian 的内部属性。如果以后的版本改了它，这个快捷键只会弹提示、不会置顶；图钉按钮和「管理置顶…」不受影响。
- 插件不会修改笔记，只保存自己的设置文件。

## 开发

纯 CommonJS，无需构建：`main.js` 就是源码。格式：Prettier，Tab 缩进，行宽 120。

由 h-ruii 在 Claude（Anthropic 的 AI 助手）协助下开发。

## 许可

[MIT](LICENSE)
