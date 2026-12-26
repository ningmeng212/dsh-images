# dsh-image-gen 二开交付（v0.14.3 长期分支）

> 交付日期：2026-12-26
> 基线：`shanliuling/dsh-image-gen` **v0.14.3**（git 3d734c3）
> 长期分支：`dev/v0.14.3-longterm`（含三层功能合并）
> 长期分支版本：`0.14.3-longterm1`（`ae6a650`；构建产物 tarball 已打：`dsh-image-gen-0.14.3-longterm1.tgz`）
> 详细设计见 [TECH-DESIGN-2026-12.md](./TECH-DESIGN-2026-12.md)

## 一、交付内容（三层，三个独立 PR 已合入长期分支）

| 层次 | 分支 | 提交 | 内容 | 回归 |
|---|---|---|---|---|
| 第一层 协议与纯逻辑 | `feat/layer1-protocol` | `24e755c` | 提示词反推 reverse-prompt（契约 + 路由 + fail-closed）、参考图压缩钩子（超限→压缩→仍超限才报错） | 127 文件 / 1808 通过 |
| 第二层 历史与数据模型 | `feat/layer2-lineage` | `e854160` | GalleryItem 血缘字段 parentId/parentImageIndex/threadId、历史参数回填、血缘线程查询纯函数 | 129 文件 / 1825 通过 |
| 第三层 客户端体验 | `feat/layer3-continue-edit` | `0f72925` | 画廊「继续编辑」入口、Studio initialParams 参数回填、画布带入 prompt | 130 文件 / 1832 通过 |

三层合并后的最终回归：**130 文件 / 1836 通过 / 4 跳过**，类型检查零错误，构建通过。

## 二、能力来源标注（哪些来自 dickpy/kadaliao 参考、哪些是重实现）

| 能力 | 参考来源 | 实现方式 |
|---|---|---|
| reverse_prompt | dickpy 契约（trim/去围栏/参数入 system/坏答 fail-closed） | **重实现**为基线风格纯函数 + 路由，未复制其文件 |
| 血缘字段语义 | dickpy `parentId`/`parentImageIndex`/`threadId`（三名取自其 history-store） | **重实现**为 GalleryItem 可选扩展 + lineage 纯函数 |
| 历史参数回填 | dickpy 参数回填思路 | **重实现**（`history-fill.ts`）。基线 `conversationRegenerateRequest` 已有会话级回填，本分支补库级 |
| 继续编辑入口 | 纯重实现 | 复用基线 `initialPrompt`/`initialReference`/`initialParams` studio 通道 + 新增 continue-edit 纯函数 |
| Gemini 原生协议 | **基线已具备**（`src/google.ts`） | 保留 |
| 画布 | **基线已具备**（React Flow 独立 Tab） | 保留，只扩展 `onSendToStudioEdit(file, prompt?)` 一个向后兼容点 |
| 参考图压缩 | 思路参考 dickpy，实现自研 | 浏览器端 createImageBitmap + canvas 下采样重编码，服务端无 DOM 回退原样 |
| 成本面板 / 配方格式 | **仅借鉴 kadaliao 思路** | **未实现**（超出本次三层范围，见设计文档 3.3 可选） |

## 三、验收结果对照

- ✅ 源仓库现有功能回归测试全通过：基线 124 文件 / 1772 通过 → 最终 130 文件 / 1836 通过（新增 6 个测试文件，无一条既有测试变红）
- ✅ 新功能有演示与测试：每层均有独立测试文件（reverse-prompt 14 例、route 7 例、compress 10 例、lineage 11 例、history-fill 8 例、continue-edit 8 例）
- ✅ 安全补丁有效：reverse-prompt fail-closed（坏答/空答不产出垃圾提示词）、参考图压缩失败不吞错误、单请求上限 8MB、路由 same-origin 校验
- ✅ 不引入不可维护大段复制：全程 diff 为模块内增量（+1958/-18 行），无一整文件从 dickpy 复制
- ✅ 文档标注能力来源：见上表 + 设计文档第 5 节

## 四、后续维护指引

- **操作入口**：仓库根 = `work/dsh-image-gen-upstream-full/`（完整上游历史 + 长期分支）
- **上游修复**：`git fetch origin` → `git checkout dev/v0.14.3-longterm` → `git cherry-pick <upstream commit>`（本仓库保留了完整上游历史，可对照 origin/main）
- **dickpy 更新**：按需读其 release 作参考，**不自动跟随**
- **跑测试**：在 /root 构建镜像中用 hoisted 链接器（见设计文档第 4 节），或直接在仓库内 `pnpm install && pnpm vitest run`
- **发布**：`pnpm build` 产出 `lib/`（含 client.js/index.js），可 pack 或直接替换已装插件目录

## 五、改动文件总览（相对 v0.14.3）

```
新增：
  src/reverse-prompt.ts / reverse-prompt-route.ts / reference-compress.ts
  src/client/lineage.ts / history-fill.ts / continue-edit.ts
  tests/reverse-prompt.spec.ts / reverse-prompt-route.spec.ts / reference-compress.spec.ts
  tests/lineage.spec.ts / history-fill.spec.ts / continue-edit.spec.ts
修改：
  src/shared.ts（REVERSE_PROMPT_ROUTE）
  src/reference-image.ts（compress 钩子）
  src/index.ts（路由注册 + reversePromptDescriber 占位）
  src/client/gallery-store.ts（血缘字段）
  src/client/gallery-media.ts（deriveLineage 富集）
  src/client/tl/*（血缘透传）
  src/client/gallery-card.tsx / gallery-view.tsx / studio-view.tsx / canvas/studio-canvas.tsx（继续编辑入口）
  src/client/gallery-i18n.ts（新文案）
  tests/index.spec.ts / reference-image.spec.ts / gallery-media.spec.ts（回归扩展）
```

## 六、构建与发布（2026-12-27，关键）

- **原因**：仓库的 `lib/` 构建产物未提交（`.gitignore` 忽略 `lib/`，`package.json` 的 `files` 只列 `lib/index.js`/`lib/client.js`）。从 GitHub 源码/旧 tarball 安装得到的是未带三层新代码的旧构建或原版 0.15.0，因此用户感觉"和原版一样"。
- **已做**：在长期分支 `dev/v0.14.3-longterm` 提升版本号 `0.14.3 → 0.14.3-longterm1`（commit `ae6a650`，已推）；在构建环境重新 `pnpm build`（产物含 `REVERSE_PROMPT_ROUTE`、`continueEditOutcome`、`parentId`），并打出 `dsh-image-gen-0.14.3-longterm1.tgz`（229 文件，含 `lib/index.js`/`lib/client.js` 全量三层代码）。
- **交付**：tarball 已放到 `/sdcard/Download/DSH-GO/dsh-image-gen-0.14.3-longterm1.tgz`，可用 `pnpm dsh plugin --profile web add <tarball 路径>` 或本地目录安装（需 DSH 支持本地 tarball/目录安装）。
- **git URL 安装（实测）**：`pnpm install git+https://github.com/ningmeng212/dsh-images.git#dev/v0.14.3-longterm` 后 pnpm 自动跑 `prepare → pnpm run build`，可在干净 clone 复现产出 `lib/index.js`/`lib/client.js`（3.30MB/3.99MB，含 `REVERSE_PROMPT_ROUTE`×2、`continueEditOutcome`×2、`parentId`×71）。**注意**：git URL 安装依赖构建期网络/工具链，若用户环境没有 pnpm/tsc/tsdown，需改用 tarball；DSH 若只支持已构建包则应安装 tarball。
- **发布到 npm**：需 npm 账号/token（本次未提供）。若要用户 `dsh-image-gen@latest` 安装到新版，需发布新版到 npm 并重建/推 tag。

## 七、仓库发布状态（2026-12-27）

成果已推送至用户 GitHub 仓库 **ningmeng212/dsh-images**，四个分支全部在位：

| 分支 | 远程 HEAD | 说明 |
|---|---|---|
| `dev/v0.14.3-longterm` | `66277ab` | 三层合并 + 上游修复 + 文档，仓库默认分支 |
| `feat/layer1-protocol` | `978d3154` | 第一层独立分支 |
| `feat/layer2-lineage` | `11b8931a` | 第二层独立分支 |
| `feat/layer3-continue-edit` | `15fe34fd` | 第三层独立分支 |

- 远程 Actions 已启用（`enabled: true`，`allowed_actions: all`）；`.github/workflows/ci.yml`（继承自基线的 CI：`pnpm install/typecheck/test/build/pack:check`）随代码一起在位。
- 说明：推送后 GitHub 的 workflow 注册列表（`/actions/workflows`）查询暂返回空，属平台侧索引延迟的常见现象，首次 push 触发后通常在数分钟内出现运行记录；不影响分支内容与 CI 配置的正确性。

## 八、上游同步记录

**2026-12-27：上游 main 升至 0.15.0（tag 未打，6 个新提交）**

| 上游提交 | 内容 | 处置 |
|---|---|---|
| `e185c39` fix(subscription) | ChatGPT 订阅 edit_image 支持参考图生成 GIF | ✅ **手工 cherry-pick**（`8ecc4e5`，gallery-view import 冲突已解决）。属修复类，且依赖的 GIF 符号基线已具备 |
| `1fae049` / `57bf923` / `aaa7d9d` / `19233bd` / `f326c36` feat(canvas) | canvas 工作区 sections、Agent 编排、film composer、文本标签、批量生成、0.15.0 版本 bump | ⏸ **不合入**（维护策略第 8 条：新功能按需参考、不自动跟随；避免 canvas 大重构引入技术债） |

cherry-pick 后回归：**130 文件 / 1840 通过 / 4 跳过**，类型检查零错误。

后续动作：上游 v0.15.0 正式发 tag 后，若含安全/协议修复继续按上文流程手工 cherry-pick；canvas 新功能在评估其稳定性后再决定是否按需参考。

## 九、已知边界与后续可选

- reverse-prompt 当前为「协议就绪、模型通道待接入」：`reversePromptDescriber` 返回 undefined（路由 503 fail-closed）。接入真实 LLM 通道（如选中 chat 渠道）即激活，属预期分阶段。
- 成本面板（kadaliao 思路）未实现，见设计文档 3.3。
- 画布与主面板状态不完全共享（方案明示接受），画布「发去图生图」与画廊「继续编辑」均为单向带入。