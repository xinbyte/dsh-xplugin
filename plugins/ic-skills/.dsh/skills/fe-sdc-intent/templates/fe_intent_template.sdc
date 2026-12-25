# SPDX-License-Identifier: Apache-2.0
# Front-End Initial Timing Intent SDC Template (Pre-Synthesis / CDC Precheck)
# NOTE: Do NOT add post-CTS propagated clocks, OCV derates, or MMMC signoff commands here.

# 1. Primary clocks (periods in ns; example: 500 MHz = 2.0 ns, 200 MHz = 5.0 ns)
create_clock -name clk_core -period 2.0 [get_ports clk_core_i]
create_clock -name clk_aux  -period 5.0 [get_ports clk_aux_i]

# 2. Clock relationships (asynchronous domains explicitly declared)
set_clock_groups -asynchronous \
  -group [get_clocks clk_core] \
  -group [get_clocks clk_aux]

# 3. Initial IO budget (30% of period placeholder budget; refine during top-level integration)
set_input_delay  -clock clk_core 0.6 [get_ports -filter "direction == in && name != clk_core_i && name != clk_aux_i"]
set_output_delay -clock clk_core 0.6 [get_ports -filter "direction == out"]

# 4. Bounded CDC datapath delay for async FIFO Gray pointers / 2-FF sync inputs
#    Rationale: limits bit-to-bit skew strictly below min(T_core, T_aux) = 2.0 ns.
#    Owner: Front-End Design | Invalidation: update if clock periods drop below 2.0 ns.
# set_max_delay -datapath_only 1.6 \
#   -from [get_cells u_async_fifo/wgray_q_reg*] \
#   -to   [get_cells u_async_fifo/u_sync_w2r/sync_q_reg[0]*]
