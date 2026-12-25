# 贡献指南（CONTRIBUTING）

感谢贡献 `github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills`！所有变更必须同时满足**人类极易读**、**AI 零歧义**与**CI 确定性可验证**三大标准。

## 1. 范围与协议红线
- **仅接受数字 IC 前端设计全流程相关内容**。PR 不得引入后端物理设计（P&R/CTS/STA Signoff/DRC/LVS）、纯模拟/AMS、或仿真/UVM Testbench 技能。
- **严格 Apache-2.0 合规**：严禁粘贴 BSL-1.1（如 `Gateflow-Plugin`）或 GPL 源码；引入外部标准概念时请注明公开规范来源（IEEE / AMBA / SystemRDL / lowRISC / Sunburst）。

## 2. 修改 Skill 的铁律
1. **仅编辑源目录 `skills/<name>/`**：切勿手工编辑 `.agents/`、`.claude/`、`.cursor/`、`.dsh/`、`.opencode/` 或 `skills-manifest.json`。修改后必须执行：
   ```bash
   python3 tools/sync_targets.py
   ```
2. **三层权威文件齐全**：
   - `RULES.md`：永久编号（例如 `FE-LINT-001`），规则 ID **永不复用或重排**；每条必须包含 `MUST` 或 `MUST NOT`、`Why` 与 `Check`。废弃规则标记 `[DEPRECATED]` 并保留原 ID。
   - `SKILL.md`：总行数严格 **≤ 150 行**，包含完整 YAML Frontmatter（`name`, `description`, `version`, `mode`, `tools_required`, `tools_optional`），以及 `Use when`、`Do NOT use when`、输入/输出契约、编号步骤流与退出/升级条件。
   - `references/` 与 `templates/`：详细规范、示例与模板按需外置，杜绝将长篇教材塞进 `SKILL.md`。
3. **零占位符**：严禁在提交的文档、模板或脚本中留下待办占位标记（如未填模板占位符或空壳函数）。

## 3. 脚本与原语标准
- **安装脚本**：`install.sh` 必须保持纯 POSIX `sh`、零 Python 依赖；`INSTALL.md` 与 `install.sh` 行为需同步。
- **Python 脚本**：`engine/`、`tools/` 及各 Skill 的 `scripts/` 必须兼容 **Python 3.10+ 标准库**，禁止新增第三方 `pip` 依赖。新增或修改 `engine/` 模块必须附带 `tests/test_engine_*.py` 单元测试。
- **黄金原语 `primitives/*.sv`**：必须兼容 IEEE 1800-2017 可综合子集、包含 `$clog2(1)` 边界保护、避免组合毛刺与隐式锁存器，并在 `tests/fixtures/bad_rtl/` 提供对应的反例验证检查有效性。

## 4. 提交前必跑验收命令
```bash
python3 tools/sync_targets.py
python3 tools/validate_repo.py
python3 tools/sync_targets.py --check
python3 -m unittest discover -s tests -v
python3 tools/run_primitive_checks.py
sh install.sh --target all --dry-run
```
若本机缺少部分开源 EDA 工具（`slang`、`verilator`、`verible-verilog-lint`、`yosys`），请在 PR 描述中诚实列出 `SKIPPED / MISSING_TOOL`，**严禁伪造 PASS 结果**。
