# 简体中文术语表（zh）

Machine-drafted glossary for reviewers. Change a term here and everywhere in this folder (`grep` the old form).

## Conventions

| Topic | Choice |
|-------|--------|
| Form of address | **你** throughout (never 您) |
| Quotation marks | Mainland curly quotes **“ ”** (single ‘ ’ only nested); never 「」 |
| Punctuation | Full-width in Chinese text: ，。：；？！（）…… Use ASCII inside placeholders, syntax, paths, keys (`codex: {id}`, `[TODO: …]`, `Ctrl/Cmd+Shift+C`) |
| Spacing | One space between Chinese and Latin words / digits / numeric placeholders (`{count} 个场景`, `Inkswell 项目`, `第 {line} 行`). **No** space around placeholders filled with names or translated labels (`打开{name}`, `向{series}添加一本书`), since they usually hold Chinese text. No spaces between Chinese characters |
| Ellipsis in menu items | Keep the single `…` of the English UI (`重命名…`) |
| Counting words | Always **字** (`{count} 字`, 字数, 字/分钟). The counter already counts CJK characters |
| Plurals | Chinese has only `.other`; `.one` holds the same text |
| Sentence style | Short labels without 。; full sentences end in 。 |

## Destinations (rail)

| English | 中文 |
|---------|------|
| Home | 主页 (phone tab "Scenes" = 场景) |
| Plan | 规划 |
| Write | 写作 |
| Revise | 修订 |
| Publish | 发布 |
| Codex | 设定集 |
| Track | 追踪 |
| Customize | 自定义 |
| Search | 搜索 |
| Help | 帮助 |

Sub-tabs: Overview 概览 · Beats 节拍 · Structure 结构 (Tree 树状 / Board 卡片板 / Grid 网格) · Runway 排期 · Threads 线索 (serials only) · Audit 检查 · Revision log 修订日志 · Analysis 分析 · Compile 编译 · Checklist 清单 · Launch 上市.

## Writing terms

| English | 中文 | Note |
|---------|------|------|
| project | 项目 | |
| book | 书 / 本书 | "Book {n}" in a series = 第 {n} 部 |
| series | 系列 | |
| standalone | 独立作品 | |
| manuscript | 书稿 | |
| scene | 场景 | |
| chapter | 章节 / 章 | 章 in counts (`{count} 章`) and short fields |
| act | 幕 | Act I = 第一幕 |
| beat | 节拍 | not 情节节拍 |
| beat sheet | 节拍表 | |
| beat template | 节拍模板 | |
| scaffold (scenes/structure) | 搭建 | |
| plotline | 情节线 | |
| plot grid | 情节网格 | |
| board | 卡片板 | Kanban = 看板 in descriptions |
| outline | 大纲 | |
| draft (a version of the book) | 稿本 | "Draft {n}" = 第 {n} 稿 |
| drafting (phase/activity) | 起草 | |
| first draft | 初稿 | |
| scene status Idea / Outlined / Draft / Written / Revised / Final | 构思 / 已列大纲 / 起草中 / 已写完 / 已修订 / 定稿 | |
| revision log | 修订日志 | |
| revision decision | 修订决定 | "applied" = 已落实 |
| snapshot (scene snapshot) | 快照 / 场景快照 | Take snapshot = 创建快照; Restore = 恢复; Compare = 对比 |
| revision audit | 修订检查 | checkpoint = 检查点 |
| style sheet | 体例表 | |
| lift-out test | 删除测试 | verify — no established Chinese term |
| to-do marker | 待办标记 | keywords like `[TODO: …]` stay English |
| marker | 标记 | |
| synopsis | 梗概 | |
| logline | 一句话梗概 | |
| theme | 主题 | |
| POV | 视角 | POV character = 视角人物 |
| character arc | 人物弧光 | |
| word count | 字数 | |
| target (word target) | 目标 / 字数目标 | |
| goal (daily/weekly) | 目标 | |
| streak | 连续天数 / 连续写作 | |
| sprint | 冲刺 | wpm = 字/分钟 |
| writing challenge | 写作挑战 | |
| milestone | 里程碑 | |
| compile | 编译 | as in Scrivener's Chinese UI |
| Set order… (Codex entry menu) | 设置顺序…（字段为“序号”） | |
| Treat every line as its own paragraph (compile) | 将每一行作为单独的段落 | |
| Compile some chapters… (dialog, #112) | 编译部分章节… | tick = 勾选 |
| Check again (pandoc) | 重新检查 | |
| PDF engine | PDF 引擎 | |
| e-reader / e-book | 电子书阅读器 / 电子书 | |
| table of contents | 目录 | |
| old name (after a rename) | 旧名称 | |
| Start fresh (settings file missing) | 全新开始 | |
| reference doc (pandoc) | 参考文档 | |
| title page | 扉页 | |
| byline / pen name | 署名 / 笔名 | |
| story bible | 故事圣经 | the exported document; Codex itself is 设定集 |
| codex entry | 设定集条目 | |
| codex type | 设定集类型 | |
| scope (global/series/books) | 范围（全局 / 系列 / 指定书） | |
| companion (sidebar) | 侧栏面板 | |
| side panel (Write's right column) | 侧面板 | |
| scene stream | 场景连读 | toolbar mode "Stream" = 连读 |
| scene inspector | 场景检查器 | |
| next-up note | 下次写作便条 | label "Next up:" = 下次写： |
| ideas inbox | 灵感 / 收集箱 | capture = 记录 |
| writing prompt | 写作提示 | |
| typewriter mode / focus mode | 打字机模式 / 专注模式 | |
| ARC / ARC reader | 试读本 / 试读读者 | |
| pre-order | 预售 | |
| launch planner | 上市规划 | |
| self-publishing checklist | 自出版清单 | |
| front / back matter | 前置内容 / 后置内容 | verify — publishing trade usage may prefer 书前辅文 / 书后辅文 |

## Serial publishing

Follows Chinese web-novel (网文) usage: a serial is 连载, posting a chapter is 发布, one scheduled posting is an 更新. **Release = 更新 everywhere**, never 发布: 发布 is already the Publish destination, so "Publish → Release" = 发布 → 更新.

| English | 中文 | Note |
|---------|------|------|
| form (story form) | 作品形式 | Novel = 小说 · Serial = 连载; "Change form to serial / novel" = 改为连载 / 改为小说 |
| serial | 连载 | "a serial" in sentences = 这部连载 / 连载 |
| Release (tab, Track card) | 更新 | |
| release list | 更新列表 | |
| Release tracking (feature) | 更新追踪 | |
| next release | 下次更新 | |
| release days | 更新日 | Chapters per release day = 每个更新日的章节数 |
| schedule | 更新计划 | "Schedule and status" = 更新计划与状态 |
| post / posted | 发布 / 已发布 | Mark as posted = 标记为已发布 · Mark as not posted = 标记为未发布 · Mark as posted today = 标记为今天已发布 |
| Mark everything up to here as posted… | 截至此章全部标记为已发布… | |
| edited since posting | 发布后已修改 | |
| Mark as updated | 标记为已同步修改 | avoids 更新 (= release); means the site copy now has the new text |
| buffer | 存稿 | "Buffer counts chapters from" = 存稿章节的最低状态 |
| status Ongoing / Complete / On hiatus | 连载中 / 已完结 / 暂停更新 | not 断更 (reads as abandoned) |
| planned chapters | 计划章节数 | |
| ready / not ready | 已就绪 / 未就绪 | |
| Copy for posting… | 复制以发布… | |
| rich text / plain text | 富文本 / 纯文本 | |
| fanfiction / web novel | 同人文 / 网络小说 | |
| AO3, Royal Road, Scribble Hub, Wattpad | kept as-is | site names |

### Plan for serials (Runway, Threads, Arcs)

| English | 中文 | Note |
|---------|------|------|
| Runway (Plan tab) | 排期 | upcoming chapters with projected post dates; verify — 跑道 reads too literal. Not 更新计划 (= schedule) |
| Posted so far (marker line) | 已发布至此 | the "posted line" in help = “已发布”分界线 |
| Buffer runs out here | 存稿到此用完 | |
| Goes up {date} | 预计 {date} 发布 | |
| Plan next chapter | 规划下一章 | placeholder chapter = 占位章节 |
| thread (Plan tab, feature) | 线索 | a plotline seen from the reader's side; not 伏笔 (only foreshadowing) |
| plant / planted | 埋下 | as in 埋下伏笔 / 埋下线索 |
| payoff / pays off | 回收 | as in 回收伏笔 |
| thread status Open / Resolved / Dropped | 未回收 / 已回收 / 已放弃 | "Resolved and dropped" = 已回收和已放弃 |
| Nothing ahead | 后续未安排 | no upcoming chapter picks the thread up |
| arc (serial story arc) | 卷 / 分卷 | 网文 volume-as-arc (第一卷); character arc stays 人物弧光. verify — alternative 故事弧 |
| Plan an arc / New arc | 规划分卷 / 新建分卷 | Start a new arc here… = 从此章开始新的一卷… |
| arc state Planned / In progress / Complete | 计划中 / 进行中 / 已完结 | |
| Endgame (Overview section) | 终局 | |
| Arc ideas (Overview section) | 分卷构想 | |
| Ch. {n} | 第 {n} 章 | range Ch. {from}–{to} = 第 {from}–{to} 章 |

## Beat structures

| English | 中文 |
|---------|------|
| Save the Cat | Save the Cat（kept as a name; known in China as 《救猫咪》） |
| Three-Act | 三幕式 |
| Hero's Journey | 英雄之旅 (beat names follow Vogler's《作家之路》) |
| Seven-Point | 七点式结构 |
| Story Circle | 故事圈 |
| Romancing the Beat | Romancing the Beat（kept; no Chinese edition) |
| 27-Chapter | 27 章结构 |
| Ten-Point Outline | 十点大纲 |

Save the Cat beats use the 《救猫咪》 names: 开场画面, 主题呈现, 铺垫, 催化剂, 争论, 进入第二幕, B 故事, 游戏时间, 中点, 坏人逼近, 一无所有, 灵魂黑夜, 进入第三幕, 结局, 终场画面.

## Obsidian UI names

| English | 中文 | Status |
|---------|------|--------|
| Settings | 设置 | |
| Hotkeys | 快捷键 | |
| Command palette | 命令面板 | |
| vault | 仓库 | verify (Obsidian zh uses 仓库) |
| vault root | 仓库根目录 | |
| frontmatter / properties | 属性 | |
| sidebar | 侧边栏 | |
| tab | 标签页 | |
| canvas | 白板 | verify |
| file explorer | 文件列表 | verify |
| Appearance → Text font | 外观 → 正文字体 | Obsidian 1.15.1 |
| Files and links → Default location for new attachments | 文件与链接 → 附件默认存放路径 | Obsidian 1.15.1 |
| In subfolder under current folder | 当前文件所在文件夹下指定的子文件夹 | Obsidian 1.15.1 |
| File Recovery → View | 文件恢复 → 查看 | Obsidian 1.15.1 |
| trash | 回收站 | |
| developer console | 开发者控制台 | |

## Inkswell UI strings quoted elsewhere

Help text quotes these labels; keep them identical if you change one: 在侧边栏中打开 · 在侧边栏中打开侧栏面板… · 插入待办标记… · 在设定集中查找 · 在本书中置顶 · 在其中新建地点… · 按章节排序 · 按章节编号排序场景 · 记录决定 · 包括已归档 · 区分大小写 · 全词匹配 · 开始写作冲刺 · 设置写作挑战 · 从备份恢复设置 · 在系列中隐藏已归档的书 · 跨设备同步写作记录 · 哪些内容计入目标 · 使用说明 · 未归入幕的章节 · 未分配的场景 · 添加到设定集作为… · 将当前笔记添加到设定集 · 设置场景字数目标… · 移入日志 · 打开模板笔记 · 场景详情 · 目标字数 · 复制标题 · 作品形式 · 改为连载 · 更新追踪 · 存稿章节的最低状态 · 计划章节数 · 发布后已修改 · 下次更新 · 线索 · 规划下一章 · 从此章开始新的一卷… · 规划分卷 · 终局 · 分卷构想 · 后续未安排 · 已回收 · 已放弃 · 构思.
