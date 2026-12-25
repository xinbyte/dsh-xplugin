# 多引擎静态 Lint 命令参考与豁免规范

## 1. 标准只读命令模板（Tier 1 商用优先 → Tier 2 开源兜底）
```bash
# [Tier 1] Synopsys VCS W-2024.09-SP1 实测校准命令（无需 -lca，跳过 simv 链接）
vlogan -full64 -sverilog -kdb +lint=all,noVCDE -f <filelist.f>
vcs -full64 -sverilog -kdb=only +lint=all,noVCDE -top <top> -f <filelist.f>
# 静态原理图/层次走查（无头模式仍需 DISPLAY + XAUTHORITY 或 xvfb-run -a）
DISPLAY=<X11_DISPLAY> XAUTHORITY=<USER_HOME>/.Xauthority verdi -dbdir simv.daidir -batch -nologo -play <cmd.tcl>

# [Tier 2] slang (IEEE 1800-2017 主力开源编译器与语义检查)
slang --std 1800-2017 --top <top> -F <filelist.f> -Weverything \
  --dfa-unique-priority --dfa-four-state --diag-json -

# [Tier 2] verilator (高信噪比语义与组合环 Lint)
verilator --lint-only -Wall --error-limit 0 --diagnostics-sarif \
  --top-module <top> -f <filelist.f>

# [Tier 2] verible-verilog-lint (风格与排版门禁)
verible-verilog-lint --rules_config=.rules --lint_fatal --parse_fatal <files>
```

## 2. Verdict 枚举（固定 6 选 1）
- `real-bug`：真实功能、锁存器、死锁、位宽截断或亚稳态缺陷。
- `mismatch-risk`：前仿与综合网表可能不一致的风险（如 `full_case`、有符号混算）。
- `intent-ok`：有明确架构理由且安全，建议补充局部精准注释或具名 Waiver。
- `style`：纯命名/格式风格差异，不影响功能。
- `setup-or-false-positive`：工具配置、黑盒声明或解析器误报。
- `needs-designer-input`：缺少设计意图，禁止猜测。

## 3. Waiver 规范
- 仅允许精确到规则 + 文件 + 信号/实例的局部豁免（如 Verilator `.vlt` 文件）。
- 严禁全局 `-Wno-WIDTH`、`-Wno-LATCH`、`-Wno-UNOPTFLAT`。
- 每条 Waiver 提案必须写明：结构安全原因、失效条件（invalidation condition）、精确豁免文本、责任人。
