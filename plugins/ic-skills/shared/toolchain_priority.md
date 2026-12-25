# 工具链双轨调度规范：商用 VCS + Verdi 优先，开源兜底

本仓库面向**纯数字 IC 前端设计全流程**（不含 UVM / 仿真测试平台、后端物理设计与纯模拟电路）。所有涉及编译、Elaboration、静态 Lint、层次走查与原理图分析的 Skill，在执行第一步时**必须先调用 `python3 engine/env_probe.py --json`**，按以下双轨优先级自动选路。

## 1. Tier 1 — 商用 Synopsys VCS + Verdi 优先（已于 `W-2024.09-SP1` 实测校准）

当环境中检测到 `vcs` + `verdi` 可执行文件且 License 可用时，`env_probe.py` 输出 `"recommended_profile": "commercial_vcs_verdi"`，强制优先启用：

| 前端阶段 | 实测校准命令模板（`W-2024.09-SP1`） | 核心检查价值与校准说明 |
| :--- | :--- | :--- |
| **两步前端编译（`vlogan`）** | `vlogan -full64 -sverilog -kdb +lint=all,noVCDE -f <filelist.f>` | 严格 IEEE 1800 词法/语法/类型检查（`W-2024.09-SP1` 无需 `-lca`，去掉可避免 `Warning-[LCA_FEATURES_ENABLED]`） |
| **纯前端 Elaboration + KDB（`vcs`）** | `vcs -full64 -sverilog -kdb=only +lint=all,noVCDE -top <top> -f <filelist.f>` | **0.54s 级极速**跳过 `simv` C++ 链接（`SIMV_EXISTS=NO`），直接生成 `simv.daidir` KDB；捕获 `CAWM-L`、`PCWM-L`、`TFIPC-L`、`URMI` 等 |
| **独立 KDB 建库（`vericom`）** | `vericom -full64 -sverilog -top <top> -f <filelist.f>` | 无需 VCS 即可生成供 Verdi 走查的 KDB 静态数据库 |
| **无头批处理 KDB 走查（`verdi`）** | `DISPLAY=<X11_DISPLAY> XAUTHORITY=<USER_HOME>/.Xauthority verdi -dbdir simv.daidir -batch -nologo -play <cmd.tcl>` | **实测避坑**：`W-2024.09-SP1` 即使加 `-batch` 仍会初始化 XtToolkit，无 `DISPLAY` 会报 `XtToolkitError::Can't open display`；无 VNC 的 SSH 服务器请改用 `xvfb-run -a`；`-nogui` 同样需要 `DISPLAY` |
| **商业静态签核（若安装）** | `vc_static_shell` / `spyglass` | 正式 Lint / CDC / RDC 商业签核（证据等级 L5 `COMMERCIAL_SIGNOFF`）；若环境未安装须如实标注 `NOT_INSTALLED` |

> **关键实测结论（多引擎互补必要性）**：在 `W-2024.09-SP1` 实测中，`vcs +lint=all,noVCDE` 精准捕获了位宽截断（`CAWM-L`）、端口位宽/缺连接（`PCWM-L`/`TFIPC-L`）和未解析模块（`URMI`），但**不会**单独报出隐式 Latch、有符号混算、`$clog2(1)` 越界、组合门控时钟、2-FF 前接组合逻辑或 AXI `valid` 依赖 `ready`。因此即便在 Tier 1 环境下，**仍须叠加** `yosys proc`、`axi_static_check.py`、`cdc_crosscheck.py` 与 `run_primitive_checks.py` 静态规则（或商业 VC SpyGlass）。
>
> **范围铁律**：VCS/Verdi 在本仓库中仅用于**纯前端编译、Elaboration、静态 Lint 与 KDB（`nSchema`/`nTrace`/`nState`）架构走查**，严禁引入 UVM Testbench 或仿真回归平台。

## 2. Tier 2 — 开源确定性兜底（无 VCS/Verdi 或 License 不可用）

当 `vcs`/`verdi` 未安装或 License 检查失败时，`env_probe.py` 输出 `"recommended_profile": "oss_fallback"`，自动降级为开源工具链：

| 前端阶段 | 开源兜底工具优先级 | 证据等级上限 |
| :--- | :--- | :--- |
| **SV 语义编译与 Lint** | `slang --std 1800-2017 -Weverything` → `verilator --lint-only -Wall` → `verible-verilog-lint` | L1 `SYNTAX_OK` / L2 `LINT_CLEAN` |
| **综合前结构预检** | `yosys`（必须捕获 `proc` Latch 日志 + `check -assert` + `stat`） | L3 `PRE_SYNTH_OK` |
| **架构/原理图/逻辑锥** | `naja-scope` MCP / `RTLView` v1.2 / `yosys write_json` → `netlistsvg` | 辅助评审视图 |
| **CDC / RDC 交叉预检** | `skills/fe-cdc-rdc-review/scripts/cdc_crosscheck.py` | L4 `STRUCTURAL_CDC_PRECHECK` |

## 3. 诚实降级铁律（零静默、零造假）

1. **区分“未安装”与“License 不可用”**：
   - 二进制不在 `PATH`：`SKIPPED / MISSING_TOOL`
   - `vcs` 存在但日志出现 `FLEXnet` / `SNPSLMD` / `License checkout failed` / `Cannot find license file`：`VCS_LICENSE_UNAVAILABLE`
2. **禁止报错跳过或伪造 PASS**：发生 License 不可用时，必须在报告头部显式记录 `VCS_LICENSE_UNAVAILABLE` 与原始关键报错行，并写明实际降级执行的 Tier 2 工具与版本。
3. **证据等级如实封顶**：Tier 2 结果绝不得宣称等价于 VCS/SpyGlass 商业签核。
