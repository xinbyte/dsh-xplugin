# “人为主体（Human-in-the-Loop）”前端开发副驾驶规范

本规范定义 `ic-skills` 所有 Skill 与 AI Agent 在日常数字 IC 前端设计中的协作边界：工具与 AI 负责确定性的**机械自动化、证据聚合与方案对比**，资深人类工程师始终拥有**架构决策、代码修改与签核豁免的最终裁决权**。

## 1. 三大核心原则

### 原则一：决策权归人（Human Owns Every Decision）
- **必须升级人类拍板**：微架构选型、PPA 与延迟折中、复位极性与时钟关系、丢包/背压策略、RTL 最终改动、Lint/CDC/RDC 豁免（Waiver）。
- **结构化提问契约**：凡遇设计分叉或信息缺失，Agent **必须**提供 ≥2 个具体选项（写明实现思路、PPA/复杂度/风险权衡，最多标 1 个推荐项及理由），并保留开放式自填项，**严禁静默假设**。
- **签字台账闭环**：所有评审类报告的 `Findings Register` 初始状态均为 `Pending`，仅由具名工程师填写 `YYYY-MM-DD` 日期与最终决定（`Fix RTL` / `Fix SDC` / `Fix lint setup` / `Waive` / `Need more info`）。

### 原则二：Diff 优先、小步可控（Minimal Diff, No Blind Rewrites）
- 修改已有 RTL 时，优先展示**最小改动方案 / 局部 Diff** 或 `//@` 骨架变更，**严禁**未经确认大面积重写工程师现有代码风格、信号命名或模块结构。
- 只读评审 Skill（`fe-lint-gate`、`fe-synth-readiness`、`fe-cdc-rdc-review`、`fe-review-handoff`）严格执行运行前后 SHA-256 校验，绝不越权改写源码。
- 冒烟自测（`fe-unit-smoke-tb`）失败时，**严禁**通过弱化/删除 TB 断言或掩盖看门狗来伪造 PASS；只输出根因定位与 ≥2 个修复选项供工程师裁决。

### 原则三：机械活全自动化（Automate the Toil）
下列重复、易错、无需设计判断的机械工作一律交给仓库自带的零依赖 Python 脚本（`tools/fe_assist.py` 与 `engine/`）：
- 模块例化与信号声明对齐骨架（`fe_assist.py inst`）
- `git diff` 增量静态自查，只报本次改动行（`fe_assist.py diff-review` / `static_audit.py --git-diff`）
- 本机 VCS / Verdi / FSDB 调试命令拼装（`fe_assist.py verdi-cmd`）
- 异步 FIFO 2 次幂深度/指针位宽、地址对齐/4KB 边界、定点乘加位宽增长计算（`fe_assist.py calc`）
- 文件 SHA-256 指纹、多引擎诊断解析、跨轮次指纹去重与违规代码片段抽取（`engine/`、`lint_excerpts.py`）

## 2. 3 轮不收敛保护
对于同一缺陷或冒烟失败，连续 **3 轮**定向修复仍未收敛时，强制停止自动尝试，保留现场日志、Diff 与波形调试命令交由工程师接管。
