# `wavejson-render` v3.0、`bytefield-svg` 与 `RTLView` v1.2 规范

## 1. `wavejson-render` v3.0 严格 WaveJSON 铁律
- 必须为合法 RFC 8259 JSON：**严禁** `//` 或 `/* */` 注释、严禁单引号、严禁尾随逗号。
- 每个 `signal` 数组项为 `{ "name": "...", "wave": "...", "data": [...] }` 或空对象 `{}` 分隔线。
- 推荐 `head`/`foot` 中注明时钟周期、复位极性与对应 `spec.json` 版本。
- 渲染验证命令：
  ```bash
  python3 -m json.tool wave.json >/dev/null
  wavejson-render --input wave.json --output wave.svg
  # 备选：wavedrom-cli -i wave.json -s wave.svg
  ```

## 2. `bytefield-svg` 位域守恒规则
- 在编写位域图前先用 Python 验证 `sum(field.width for field in reg) == reg_width`。
- 保留位（Reserved）必须显式标注位宽及读写行为（`RAZ/WI` 或 `RO 0`）。
- 推荐与 `fe-csr-rdl` 的 SystemRDL 定义保持单一事实源同步。

## 3. `RTLView` v1.2 与 `netlistsvg` 适用分工
- **`RTLView` v1.2**：适用于模块级/子系统级架构评审框图（清晰展示端口方向、时钟域色块、子模块边界与 `prim_*` 原语复用）。
- **`netlistsvg`**：适用于从 `yosys write_json` 导出的精确连线级原理图（适合排查小模块组合环或门控逻辑）。
- 严禁把大型 SoC 顶层网表直接丢进 `netlistsvg`，应先按层次分块导出。
