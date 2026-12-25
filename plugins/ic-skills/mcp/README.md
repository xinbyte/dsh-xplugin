# 推荐数字 IC 前端 MCP Server 配置指南

`ic-skills` 遵循 **“Skills 流程门禁 + MCP 精确语义检索 + 确定性 CLI 工具”** 三位一体架构。本目录提供 4 个经行业验证的数字前端 MCP Server 预设配置（详见 [`mcp-presets.json`](mcp-presets.json)）。

## 推荐搭配总览

| MCP Server | 开源协议 | 核心数字前端价值 | 离线 / Air-gapped 支持 |
| :--- | :---: | :--- | :---: |
| **`naja-scope`** | Apache-2.0 | Elaborated SV/Verilog/门级网表跨层 `get_drivers`/`get_loads`/`trace_cone` 逻辑锥追踪。CVA6 17 题基准：**17/17**（省 **5× Token**）。 | 支持（本地 wheel / pip 镜像） |
| **`corvidex-mcp`** | MIT | 混合检索（SQLite FTS5 + 向量）+ 可选 `Veridian` / `vhdl_ls` LSP 符号查询（`find_definition`/`find_references`）。 | 支持（官方 Air-gapped Release 包） |
| **`pyipxact-de`** | Apache-2.0/MIT | IEEE 1685-2009/2014/2022 IP-XACT schema 校验、地址映射与总线检查。 | 支持（本地 wheel） |
| **`vivado-mcp`** | Apache-2.0 | FPGA 原型验证阶段的离线 `.xpr` 检查、`.xdc` lint 与 RTL/CDC 检查钩子。 | 支持（本地工具环境） |

## 离线 / 企业内网（Air-gapped）安全原则
1. **关闭危险逃生门**：`naja-scope` 的 `NAJA_SCOPE_ENABLE_PYTHON` 默认为关闭（含未沙箱化的 `eval/exec`），共享环境严禁开启。
2. **仅监听回环地址**：如使用 HTTP 传输模式，必须绑定 `127.0.0.1` 或受信任隧道；优先使用本地 `stdio` 模式。
3. **无外网部署**：将 `naja-scope`、`pyipxact-de` 及 `corvidex-mcp` 的离线模型/wheelhouse 提前镜像至内网 PyPI 或制品库。
4. **不可用时平稳降级**：所有 `ic-skills` 核心脚本与流程均**不强依赖** MCP Server，MCP 缺失时仍可完整通过 `engine/` CLI 运行。

## 快速接入示例（Claude Code）
```bash
claude mcp add naja-scope -- uvx naja-scope
claude mcp add corvidex-mcp -- corvidex-mcp
claude mcp add pyipxact-de -- pyipxact-de-mcp
```
