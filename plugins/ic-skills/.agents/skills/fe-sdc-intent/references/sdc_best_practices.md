# 前端初始 SDC 最佳实践与禁忌

1. **用 `set_max_delay -datapath_only` 取代粗暴 `set_false_path`**：
   - 对 `prim_fifo_async` 格雷码指针，设置最大数据路径延迟 ≤ `min(T_wclk, T_rclk)`（保守取 `0.8 * min(...)`），确保多比特格雷码相对偏斜小于 1 个源/目的周期。
   - 若直接写 `set_false_path -from [get_clocks clk_a] -to [get_clocks clk_b]`，一旦布线绕远，格雷码某位延迟超 1 周期即发生致命误采。
2. **明确 `create_generated_clock`**：任何 RTL 内部分频器、时钟多路复用器输出必须显式声明 `create_generated_clock`，严禁再额外建独立的 `create_clock` 切断与源时钟的相位关系。
3. **IO 延迟预算原则**：缺少板级/上级模块精确数据时，默认按目标周期的 30%–50% 预留给外部路径（并显式标注为初始预算，供 PD/顶层收敛时更新）。
4. **前端不做的事**：不要在 `fe_intent.sdc` 中写死 `set_propagated_clock`、多角 OCV `set_timing_derate` 或手填 CTS latency。
