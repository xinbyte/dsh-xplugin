---
name: fe-diagram-wave
description: Generate and validate digital front-end timing waveforms (wavejson-render v3 / WaveDrom), bitfield diagrams (bytefield-svg), and RTL architecture views (RTLView v1.2 / netlistsvg).
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - verdi
  - vericom
  - wavejson-render
  - wavedrom-cli
  - bytefield-svg
  - rtlview
  - netlistsvg
  - yosys
---

# fe-diagram-wave — 时序图、位域图与 RTL 架构可视化

原生整合 `wavejson-render` v3.0 严格 WaveJSON 规范、`bytefield-svg` 位域校验、`RTLView` v1.2 / `netlistsvg`，并在具备 Verdi 环境时优先借助 **KDB + `nSchema` / `nState`** 辅助原理图与状态机走查。

## Use when
- 需要为接口协议、握手反压、流水线或 CDC 机制绘制离线可渲染时序图。
- 需要绘制协议帧格式或 CSR 寄存器位域图并校验总位宽守恒。
- 需要输出供设计评审使用的 RTL 架构框图、原理图或 Verdi KDB 状态机/连接走查。

## Do NOT use when
- 仅需定义接口行为与端口契约（先用 `fe-spec-arch`）。
- 需要生成 SystemRDL 寄存器代码/头文件（转用 `fe-csr-rdl`）。
- 涉及版图、封装引脚图或模拟电路原理图。

## Input / Output Contract
- **Inputs**：`spec.json` / `arch_spec.md` / `.rdl` / 可综合 `.sv` / 可选 Verdi KDB（`simv.daidir`）。
- **Outputs**：严格 WaveJSON（`.json`）、位域定义与校验报告、RTLView YAML（`.yaml`）、`netlistsvg` JSON，及已安装的渲染器生成的 `.svg`/`.png`。

## Workflow
1. **探测本地渲染与 Verdi 工具**：
   ```bash
   python3 engine/env_probe.py --tools verdi vericom wavejson-render wavedrom-cli bytefield-svg rtlview netlistsvg yosys
   ```
   记录缺失工具（按 `FE-DIAG-004` 不伪造导出图）。
2. **生成时序波形源（`wavejson-render` v3.0）**：按 `references/wavejson_v3_rules.md` 写出无注释严格 JSON，运行 `python3 -m json.tool <file>.json` 校验，并用 `wavejson-render` 或 `wavedrom-cli` 渲染 SVG/PNG。
3. **生成位域图并执行位宽守恒校验**：
   ```bash
   python3 skills/fe-diagram-wave/scripts/bytefield_check.py <bitfields.json|regs.md> --width 32
   ```
   确认零重叠、零空洞且总位宽等于字宽，再用 `bytefield-svg` 导出 SVG。
4. **生成架构/原理图视图（明确分工）**：
   - **Verdi 走查（Tier 1 优先）**：若存在 KDB，用 `verdi -dbdir simv.daidir` 的 `nSchema`/`nState`（无头 `-batch` 需有效 `DISPLAY`+`XAUTHORITY` 或 `xvfb-run -a`）做交互/批处理核对。
   - **文档化架构框图**：按 `templates/rtlview_arch_template.yaml` 生成 `RTLView` v1.2 YAML 并渲染。
   - **轻量连线图**：若 `yosys` 与 `netlistsvg` 可用，经 `write_json` 导出 SVG。
5. **双文件核对**：确认每个 `.svg`/`.png` 旁边保留可 diff 源文件（`FE-DIAG-006`），且图注关联 `spec.json` 契约章节。

## Exit Criteria & Escalation
- **完成条件**：所有源文件通过 JSON/YAML/位宽守恒校验，可用渲染器均成功生成 SVG/PNG，缺失工具如实标 `MISSING_TOOL / NOT_RUN`。
- **升级条件**：连续 **3 轮**渲染语法或 `yosys write_json` 失败时，保留源文件和报错日志升级工程师处理。

## References & Templates
- [`scripts/bytefield_check.py`](scripts/bytefield_check.py) — 位域位宽守恒（无重叠/无空洞）校验脚本
- [`references/wavejson_v3_rules.md`](references/wavejson_v3_rules.md) — `wavejson-render` v3.0 与 `bytefield-svg` / `RTLView` 规范
- [`templates/axi_handshake_wave.json`](templates/axi_handshake_wave.json) — 严格 WaveJSON 握手反压示例
- [`templates/rtlview_arch_template.yaml`](templates/rtlview_arch_template.yaml) — `RTLView` v1.2 架构视图模板
