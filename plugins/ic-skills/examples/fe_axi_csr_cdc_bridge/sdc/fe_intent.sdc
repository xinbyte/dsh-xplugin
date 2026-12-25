# SPDX-License-Identifier: Apache-2.0
# Front-End Initial Timing Intent SDC for fe_axi_csr_cdc_bridge
# NOTE: No blanket set_false_path between asynchronous clocks; CDC paths bounded
#       with set_max_delay -datapath_only <= 0.8 * min(T_cfg, T_core) = 1.6 ns.

# 1. Primary clocks
create_clock -name clk_cfg  -period 5.0 [get_ports clk_cfg_i]
create_clock -name clk_core -period 2.0 [get_ports clk_core_i]

# 2. Generated gated clock (prim_icg)
create_generated_clock -name core_gclk \
  -source [get_ports clk_core_i] \
  -divide_by 1 \
  [get_pins u_core_icg/gclk_o]

# 3. Asynchronous clock group declaration
set_clock_groups -asynchronous \
  -group [get_clocks clk_cfg] \
  -group [get_clocks {clk_core core_gclk}]

# 4. Initial IO delay budgets (30% of respective clock period)
set_input_delay  -clock clk_cfg  1.5 [get_ports {s_axil_awvalid_i s_axil_awaddr_i* s_axil_wvalid_i s_axil_wdata_i* s_axil_wstrb_i* s_axil_bready_i s_axil_arvalid_i s_axil_araddr_i* s_axil_rready_i}]
set_output_delay -clock clk_cfg  1.5 [get_ports {s_axil_awready_o s_axil_wready_o s_axil_bvalid_o s_axil_bresp_o* s_axil_arready_o s_axil_rvalid_o s_axil_rdata_o* s_axil_rresp_o* irq_o}]
set_input_delay  -clock clk_core 0.6 [get_ports {m_cmd_ready_i s_rsp_valid_i s_rsp_data_i*}]
set_output_delay -clock clk_core 0.6 [get_ports {m_cmd_valid_o m_cmd_data_o* s_rsp_ready_o}]

# 5. Bounded CDC datapath delays
#    Owner: Front-End Design | Invalidation: update if clk_core period < 2.0 ns.
set_max_delay -datapath_only 1.6 \
  -from [get_cells u_cmd_fifo_async/wgray_q_reg*] \
  -to   [get_cells u_cmd_fifo_async/u_sync_w2r/sync_q_reg*]

set_max_delay -datapath_only 1.6 \
  -from [get_cells u_cmd_fifo_async/rgray_q_reg*] \
  -to   [get_cells u_cmd_fifo_async/u_sync_r2w/sync_q_reg*]

set_max_delay -datapath_only 1.6 \
  -from [get_cells u_rsp_fifo_async/wgray_q_reg*] \
  -to   [get_cells u_rsp_fifo_async/u_sync_w2r/sync_q_reg*]

set_max_delay -datapath_only 1.6 \
  -from [get_cells u_rsp_fifo_async/rgray_q_reg*] \
  -to   [get_cells u_rsp_fifo_async/u_sync_r2w/sync_q_reg*]

set_max_delay -datapath_only 1.6 \
  -from [get_cells {ctrl_en_q_reg ctrl_cg_en_q_reg}] \
  -to   [get_cells {u_sync_ctrl_en/sync_q_reg* u_sync_cg_en/sync_q_reg*}]
