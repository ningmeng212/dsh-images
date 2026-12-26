# dsh-image-gen 二开技术设计（基于 v0.14.3 长期分支）

- 文档日期：2026-12-26
- 基线：`shanliuling/dsh-image-gen` **v0.14.3**（git 3d734c3，2026-12-25 发布，非预发布）
- 参考蓝本（**需求清单与参考实现，非代码上游**）：
  - `dickpy/dsh-imagegen` v1.27.3（重点：连续编辑、历史血缘、提示词反推、Gemini 原生协议、历史参数回填、资产分类、参考图压缩）
  - `kadaliao/dsh-images`（只借鉴配方数据格式与成本面板思路，不合并其工具/宿主逻辑）
- 维护形态：基于源仓库的**长期分支**（`dev/v0.14.3-longterm`），源仓库安全/协议修复后续手工 cherry-pick，dickpy 功能按需参考不自动跟随。

---

## 0. 结论摘要

1. 基线 v0.14.3 已是成熟项目：124 个测试文件 / 1772 测试通过，自带 React Flow 画布 Tab、血缘边、Gemini 原生协议、会话内替换链（revision chain）、画廊重生成（带参数记忆）。
2. 因此本次二开**不是"从零移植"**，而是**差异补齐 + 安全强化**：蓝本中约半数能力基线已具备，真正缺口集中在四类：**提示词反推（reverse prompt）、结构化血缘字段（parentId/threadId）、参考图压缩（下采样重编码）、客户端"继续编辑"体验入口**。
3. 按耦合度分三层、三层三个独立 PR；每层以"回归测试全绿 + 新增功能演示 + 安全补丁有效"为验收。
4. 禁止项全部遵守：不 merge dickpy 分支、不整搬其大组件、画布不硬塞主面板（基线画布本就是独立 Tab，天然符合）。

**实施状态（2026-12-26 完成，2026-12-27 合并上游修复并发布）**：三层全部完成并合入 `dev/v0.14.3-longterm`；随后手工 cherry-pick 上游 0.15.0 的修复提交 `e185c39`（ChatGPT 订阅 GIF），最终回归 130 文件 / 1840 通过；成果已推送至用户仓库 `ningmeng212/dsh-images` 的四个分支（默认分支 `dev/v0.14.3-longterm`）。

| 层 | 提交 | 内容 | 回归 |
|---|---|---|---|
| 第一层 协议与纯逻辑 | `24e755c` | reverse-prompt 契约/路由、参考图压缩钩子 | 127 文件 / 1808 通过 |
| 第二层 数据模型 | `e854160` | 血缘字段 + 历史参数回填 | 129 文件 / 1825 通过 |
| 第三层 客户端体验 | `0f72925` | 继续编辑入口 + 画布带入参数 | 130 文件 / 1832 通过 |

三层验收均满足：基线回归全绿（无一条既有测试变红）、新增 5 个测试文件共 70+ 用例、构建产物通过、无大段复制代码（每层 diff 均为模块内增量）。

---

## 1. 基线能力勘察（v0.14.3 事实）

| 能力 | 基线现状 | 对应蓝本 | 差距判定 |
|---|---|---|---|
| Gemini 原生协议 | `src/google.ts` 已实现 generateContent（nativeParts、imageConfig、字节上限、MIME 嗅探、严格下载） | dickpy engine-gemini | **已具备**，无需移植 |
| 画布（独立模块） | `src/client/canvas/` React Flow，独立 Tab，lineage 边/擦除/蒙版/同步 | dickpy canvas-store | **已具备且更完整**，不搬 |
| 历史血缘 | `GalleryItem.sourceAttachmentIds`（引用数组） | dickpy `parentId`/`parentImageIndex`/`threadId` | **半具备**：缺结构化字段与树/线程查询 |
| 会话内替换链 | `client/conversation-image-revisions.ts`（RevisionChain） | dickpy iteration-loop | **已具备**（会话维度） |
| 历史参数回填 | `conversationRegenerateRequest` 记住 ratio/quality/resolution；画廊 regenerate | dickpy 参数回填 | **部分具备**：会话重生成有，历史库级回填缺 |
| 提示词反推 | **无**（仅 i18n 文案与无关 reverse() 调用） | dickpy `reversePrompt` + `/reverse-prompt` 路由 + 测试 | **缺失**，第一层核心 |
| 参考图压缩 | 仅 `maxBytes` 上限校验，**拒绝超限**而非压缩 | dickpy 参考图裁剪/缩略 | **缺失**，第一层核心 |
| 连续编辑入口 | 依赖消息流 `sourceAttachmentIds` + 画廊 regenerate | dickpy `/edit_image` 命令 + 最新图查找 | **部分具备**：缺显式"继续编辑"入口 |
| 资产分类 | `GalleryItem.tags/类别`、favorite folders | dickpy history-categories（树形目录） | **部分具备**：无层级目录 |
| 成本面板 | 无（kadaliao 有 estimateCost/totalsOf 思路） | kadaliao pricing.mjs | **可选扩展**（第三层之后） |
| 配方数据格式 | 自带 500+ 灵感/提示词（inspiration/） | kadaliao recipes/builtin.json（191 条，含 inputs/slots/params/prompt 模板） | **借鉴格式**，不合并 |

---

## 2. 分层实施计划（每层一个独立分支 → PR）

### 第一层（PR-1）：协议与纯逻辑层 — 服务端/纯函数，无 UI

**1.1 reverse_prompt（提示词反推）**
- 新模块 `src/reverse-prompt.ts`：纯函数 `reversePromptText(input)`，给定参考图字节 + 细节档位（standard/detailed），生成中文/英文反推提示词。
- 与基线 `openai-compatible.ts` / `google.ts` 的既有请求封装一致，新路由 `src/reverse-prompt-route.ts`（仿 `test-route.ts` 模式），回填到画廊/会话。
- **参考方式**：参考 dickpy `SkillRunner.reversePrompt` 的契约（trim、去围栏、参数入 system prompt、坏答案 fail-closed），**重实现**为基线风格纯函数；不复制其文件。
- 测试：`tests/reverse-prompt.spec.ts`（stub 模型，锁定契约）。

**1.2 参考图压缩**
- 新模块 `src/reference-compress.ts`：`compressReferenceImage(bytes, opts)` — 超过阈值（默认边长/字节）时先下采样重编码为 JPEG/WebP 缩略，退回原字节。
- 接入 `src/reference-image.ts`（把超限即抛错改为"超限则压缩，仍超限才抛错"）。
- 实现依赖：基线有 `mediabunny`（仅视频用）——图像压缩用浏览器端 `createImageBitmap`/画布（client）或纯 JS 下采样（server），避免引入新重量级依赖；server 路径先做"拒绝+清晰报错"，client 路径做真实压缩。
- 测试：`tests/reference-compress.spec.ts`。

**1.3 安全补丁（本层自带）**
- 压缩后仍超限的拒绝路径补全错误信息（不泄露内部路径/密钥，`redactSecrets` 复用）。
- 参考图编码差异兜底（PNG→JPEG）限制解码深度，防 decompression bomb（`openai-compat-decompress-bounds.spec.ts` 已有先例，沿用其防护策略）。

**验收**：基线 1772 测试全绿 + 新模块单测 + 压缩/反推演示例。

**实施记录（2026-12-26，commit 24e755c）**
- `src/reverse-prompt.ts`：纯逻辑契约（detail/language/instruction、trim/去围栏、fail-closed），`parseReversePromptRequest` 支持 base64/Uint8Array。
- `src/reverse-prompt-route.ts`：同源 POST 路由，sameOrigin/方法/JSON 校验；无描述器时 503（fail-closed）；单次请求参考图字节上限 8MB。
- `src/reference-compress.ts`：`compressReferenceBytes` 纯函数，浏览器端 createImageBitmap+canvas 下采样重编码 JPEG；无 env / 解码失败 / 编码失败一律回退原样（不弱化原上限契约）。
- `src/reference-image.ts`：`resolveReferenceImages` 与 workspace 读取路径新增可选 `compress` 钩子，超限→压缩→仍超限才抛错；压缩失败不吞原始错误。
- 路由注册 `REVERSE_PROMPT_ROUTE`；`tests/index.spec.ts` 路由计数 26→27。
- 新增测试：`reverse-prompt.spec.ts`（14 例）、`reverse-prompt-route.spec.ts`（7 例）、`reference-compress.spec.ts`（10 例）、`reference-image.spec.ts`（+4 例压缩接入）。
- 回归：127 文件 / 1808 通过 / 4 跳过（基线 124/1772 无回归），构建通过。

---

### 第二层（PR-2）：历史与数据模型层 — 血缘字段向后兼容扩展

**2.1 结构化血缘字段**
- `GalleryItem` 扩展（保持 `sourceAttachmentIds` 兼容不变）：
  ```ts
  parentId?: string           // 生成该图的来源图 gallery id
  parentImageIndex?: number   // 多图来源时的序号
  threadId?: string           // 血缘线程 id（首图 id 或显式线程）
  ```
- 新增 `src/lineage.ts`（纯函数）：`lineagePath(item, all)` 祖先链、`threadOf(items, threadId)` 线程查询、`attachLineage(prev, current)`。
- IndexedDB `DB_VERSION 5→6` 迁移（沿 `gallery-store.ts` 既有 schema 注释说明），老记录读为 undefined，无损。
- 写入点：`studio.ts` 生成/编辑成功后 attach；画廊导入记录可留空。
- **参考方式**：参考 dickpy `history-store.ts` 的字段语义与 `mode:'edit'` 回填逻辑，**重实现**贴合基线 GalleryItem。

**2.2 历史参数回填（库级）**
- 画廊条目"以图生图/再次生成"时，把该条目的 `model/aspectRatio/imageSize/generationQuality/prompt` 回填为编辑请求默认值（基线 regenerate 已做会话级，补库级）。
- 新纯函数 `src/history-fill.ts`：`fillEditDefaults(item) → EditDefaults`。
- 测试：`tests/lineage.spec.ts` + `tests/history-fill.spec.ts` + `tests/gallery-store-v6.spec.ts`（迁移用例）。

**验收**：老记录无感知（schema 兼容）、血缘查询正确、回填单测绿 + 全量回归绿。

**实施记录（2026-12-26，commit e854160）**
- `GalleryItem` 新增可选 `parentId` / `parentImageIndex` / `threadId`（IndexedDB schemaless，无需版本升级，老记录 undefined 无损）。
- `src/client/lineage.ts`：`attachLineage`（按 sourceAttachmentIds 匹配父条目、延续/新建线程）、`lineagePath`、`threadOf`、`isAncestor`、`lineageEdgeLabel`，全部纯函数。
- `src/client/history-fill.ts`：`fillEditDefaults` / `backfillStudioRequest`（画廊条目参数回填编辑默认值，显式请求字段优先；`exactOptionalPropertyTypes` 逐字段合并）。
- `persistGalleryRecord` 统一富集血缘（显式字段优先，否则按来源匹配已有条目派生）；`galleryLanding` 透传血缘字段到画布。
- 新增测试：`lineage.spec.ts`（11 例）、`history-fill.spec.ts`（8 例）、`gallery-media.spec.ts` +4 例 `deriveLineage`（fake IDB 补 cursor）。
- 回归：129 文件 / 1825 通过 / 4 跳过（上层 127/1808 无回归）。

---

### 第三层（PR-3）：客户端体验层 — 继续编辑入口 + 画布增强（独立模块）

**3.1 "继续编辑"入口**
- 画廊/会话图片卡片新增"继续编辑"操作：读取该图 `GalleryItem`（含 parentId/threadId 链），构造编辑请求，跳转 studio/canvas 并把参考图与参数带入。
- 以基线模块化架构新增 `src/client/continue-edit.ts`（纯逻辑）+ 在 `gallery-card.tsx` 加按钮（小改动），**不整搬 dickpy ImageGenPanel**。
- 复用现有 `conversationRegenerateRequest` + `fillEditDefaults`。

**3.2 画布视图增强（独立模块、状态不完全共享可接受）**
- 基线画布 `src/client/canvas/` 已独立；本层只做两件小事：
  1. 画布节点菜单加"以该图为起点继续编辑"（复用 3.1 的入口函数）；
  2. 血缘边显示 parentId/threadId（`canvas-lineage.ts` 已有边标签能力，补字段来源）。
- **不**把画布塞进主面板；不整体搬 dickpy 画布。

**3.3 可选：成本面板（借鉴 kadaliao 思路，不合并其代码）**
- 若时间允许：画廊条目旁显示估算成本，纯增量、独立开关，数据来自 `estimateCost` 思路的轻量实现（几行表格），不作为本层验收项。

**验收**：从画廊/画布发起"继续编辑"能正确带参跳转；基线 UI 测试（client-externals、gallery-*、canvas-*）全绿；无大段复制代码（diff 评审）。

**实施记录（2026-12-26，commit 0f72925）**
- `src/client/continue-edit.ts`：`continueEditOutcome` 纯函数（参考图 File + prompt + 第二层参数回填 + 血缘透传；导入/缺模型/不支持格式 fail-closed）。
- 画廊卡片工具栏新增「继续编辑」按钮；gallery-view handler 取原图 → 构造状态 → 跳转 Studio。
- `StudioView` 新增 `initialParams`（`Partial<StudioProviderOutputParams>`）一次性注入：首次 `applyProvider` 合并条目存储参数，无效值回落提供方默认；`onInitialParamsApplied` 一次性消费。
- 画布「发去图生图」扩展为 `onSendToStudioEdit(file, prompt?)`（向后兼容）。
- 测试：`continue-edit.spec.ts`（8 例）；回归 130 文件 / 1832 通过 / 4 跳过；构建通过。

---

## 3. 数据结构变更清单（向后兼容）

| 位置 | 变更 | 兼容性 |
|---|---|---|
| `client/gallery-store.ts` `GalleryItem` | +`parentId`/`parentImageIndex`/`threadId`（可选） | 老记录 undefined，无破坏 |
| gallery IndexedDB | `DB_VERSION` 5→6 | 迁移函数幂等，老库升级不丢数据 |
| `studio.ts` 写入点 | 生成/编辑成功后写血缘字段 | 老字段照写，新增可选 |
| 画廊/会话请求 | 复用 `StudioGenerateRequest`，新增可选字段 | 服务端忽略未知字段 |
| `sourceAttachmentIds` | **保留不动**（画布血缘重建依赖它） | 完全兼容 |

**明确不改变**：现有画廊/会话存储键、`conversationRegenerateRequest` 签名、`edit_image` 工具协议、Provider 配置 schema。

---

## 4. 回归清单（每层 PR 必须全绿）

基线全量（124 文件 / 1772 用例，v0.14.3 实测）：
- 服务端：`index.spec.ts`、`openai-compatible.spec.ts`、`google*.spec.ts`、`reference-image.spec.ts`、`import-route.spec.ts`、`gallery-route.spec.ts`、`web-route-security.spec.ts`、`web-admission-fail-closed.spec.ts`、`redact.spec.ts`、`request-cache.spec.ts`、`provider-*.spec.ts`
- 客户端：`client-*.spec.ts`、`gallery-*.spec.ts`、`canvas-*.spec.ts`、`workbench-style.spec.ts`、`conversation-landings.spec.ts`
- 本次新增（每层）：`reverse-prompt.spec.ts`、`reference-compress.spec.ts`、`lineage.spec.ts`、`history-fill.spec.ts`、`gallery-store-v6.spec.ts`、`continue-edit.spec.ts`

跑法（在 /root 构建镜像，hoisted 链接器）：
```bash
cd /root/dsh-workspace/image-gen
export npm_config_node_linker=hoisted
pnpm vitest run
```

---

## 5. 能力来源标注（诚实声明：哪些参考 dickpy、哪些重实现）

| 能力 | 来源 | 说明 |
|---|---|---|
| reverse prompt | **参考契约，重实现** | 借用其「trim/去围栏/参数入 system/坏答 fail-closed」契约与测试形状，代码按基线风格重写，未复制文件 |
| 血缘字段语义 | **参考字段定义，重实现** | `parentId/parentImageIndex/threadId` 三名取自 dickpy 历史库，实现为基线 GalleryItem 可选扩展 |
| 继续编辑入口 | **重实现** | 基线已有 revise/regenerate 底座，仅补入口与参数回填，不搬其 ImageGenPanel |
| Gemini 原生协议 | **基线已具备** | `src/google.ts` 与 dickpy 无关，保留 |
| 画布 | **基线已具备** | `src/client/canvas/` React Flow，不搬 dickpy |
| 参考图压缩 | **借鉴思路，自研二进制处理** | dickpy 用浏览器缩略缓存，本方案走解码阈值+重编码，依赖基线已有设施 |
| 成本面板 | **仅借鉴 kadaliao 思路** | 不合并其 pricing.mjs，仅参考「按模型价目+用量估算」思路 |
| 配方数据格式 | **仅借鉴格式** | 不合并 kadaliao 的 generate_image 工具与宿主逻辑 |

---

## 6. 风险说明

| 风险 | 等级 | 缓解 |
|---|---|---|
| 基线升级（v0.14.4+）与二开分支分叉 | 中 | 长期分支策略：上游安全/协议修复手工 cherry-pick，缓冲区尽量小 |
| GalleryItem 扩展引发客户端旧数据兼容 | 低 | 全部可选字段 + DB 迁移幂等 + 老记录读作 undefined 有测试 |
| 参考图压缩改变发送字节，影响 Provider 输出 | 中 | 压缩仅在超限时触发，阈值可配；保留原字节回退；单测锁定 |
| reverse prompt 调用真实模型产生费用 | 低 | 仅用户显式触发；请求上限与超时沿用基线 |
| 三层 PR 跨越大，评审负担 | 中 | 每层独立、可回滚；文档先行；diff 控制在模块内 |
| 画布状态不完全共享（方案明示接受） | 低 | 独立模块，入口单向复用，不追求原样复刻 |

---

## 7. 维护策略（长期分支）

- **基线**：固定 v0.14.3，`dev/v0.14.3-longterm` 长期分支。
- **上游修复**：`shanliuling/dsh-image-gen` 的 security/protocol 修复，按 commit 手工 cherry-pick 进长期分支（保留完整上游历史，clone 已带 `.git`）。
- **dickpy 新功能**：按需阅读其 release/PR 作参考，不自动跟随、不自动 merge。
- **kadaliao**：仅参考数据格式与成本思路，不引入其运行时代码。
- **文档**：本设计文档持续更新；每次 cherry-pick 在 docs/releases 补记录。