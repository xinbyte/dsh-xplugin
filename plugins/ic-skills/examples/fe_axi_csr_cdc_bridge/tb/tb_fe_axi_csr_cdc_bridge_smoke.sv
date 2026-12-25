// SPDX-License-Identifier: Apache-2.0
// Directed unit smoke testbench for fe_axi_csr_cdc_bridge (Zero UVM / VIP deps)
// Covers:
//   1. Async reset release & valid==0 checks in both clock domains
//   2. AXI4-Lite CSR read/write loopback, STATUS check, empty RSP SLVERR, W1C IRQ clear
//   3. Dual-clock async FIFO transfer (200 MHz <-> 500 MHz) & backpressure stability
//   4. Independent watchdog timeout & [FINISH] PASS / [FINISH] FAIL marker
`timescale 1ns/1ps

module tb_fe_axi_csr_cdc_bridge_smoke;

  localparam int unsigned CFG_PERIOD_NS  = 5;    // 200 MHz
  localparam int unsigned CORE_PERIOD_NS = 2;    // 500 MHz
  localparam int unsigned WATCHDOG_CYCS  = 2000;

  logic        clk_cfg_i;
  logic        rst_cfg_ni;
  logic        clk_core_i;
  logic        rst_core_ni;
  logic        scan_en_i;

  logic        s_axil_awvalid_i;
  logic        s_axil_awready_o;
  logic [7:0]  s_axil_awaddr_i;
  logic        s_axil_wvalid_i;
  logic        s_axil_wready_o;
  logic [31:0] s_axil_wdata_i;
  logic [3:0]  s_axil_wstrb_i;
  logic        s_axil_bvalid_o;
  logic        s_axil_bready_i;
  logic [1:0]  s_axil_bresp_o;

  logic        s_axil_arvalid_i;
  logic        s_axil_arready_o;
  logic [7:0]  s_axil_araddr_i;
  logic        s_axil_rvalid_o;
  logic        s_axil_rready_i;
  logic [31:0] s_axil_rdata_o;
  logic [1:0]  s_axil_rresp_o;

  logic        irq_o;

  logic        m_cmd_valid_o;
  logic        m_cmd_ready_i;
  logic [31:0] m_cmd_data_o;

  logic        s_rsp_valid_i;
  logic        s_rsp_ready_o;
  logic [31:0] s_rsp_data_i;

  int unsigned err_cnt;
  logic [31:0] rx_cmds [3];
  int unsigned rx_cnt;

  fe_axi_csr_cdc_bridge #(
    .DATA_WIDTH  (32),
    .ADDR_WIDTH  (8),
    .FIFO_ADDR_W (3)
  ) u_dut (
    .clk_cfg_i        (clk_cfg_i),
    .rst_cfg_ni       (rst_cfg_ni),
    .clk_core_i       (clk_core_i),
    .rst_core_ni      (rst_core_ni),
    .scan_en_i        (scan_en_i),
    .s_axil_awvalid_i (s_axil_awvalid_i),
    .s_axil_awready_o (s_axil_awready_o),
    .s_axil_awaddr_i  (s_axil_awaddr_i),
    .s_axil_wvalid_i  (s_axil_wvalid_i),
    .s_axil_wready_o  (s_axil_wready_o),
    .s_axil_wdata_i   (s_axil_wdata_i),
    .s_axil_wstrb_i   (s_axil_wstrb_i),
    .s_axil_bvalid_o  (s_axil_bvalid_o),
    .s_axil_bready_i  (s_axil_bready_i),
    .s_axil_bresp_o   (s_axil_bresp_o),
    .s_axil_arvalid_i (s_axil_arvalid_i),
    .s_axil_arready_o (s_axil_arready_o),
    .s_axil_araddr_i  (s_axil_araddr_i),
    .s_axil_rvalid_o  (s_axil_rvalid_o),
    .s_axil_rready_i  (s_axil_rready_i),
    .s_axil_rdata_o   (s_axil_rdata_o),
    .s_axil_rresp_o   (s_axil_rresp_o),
    .irq_o            (irq_o),
    .m_cmd_valid_o    (m_cmd_valid_o),
    .m_cmd_ready_i    (m_cmd_ready_i),
    .m_cmd_data_o     (m_cmd_data_o),
    .s_rsp_valid_i    (s_rsp_valid_i),
    .s_rsp_ready_o    (s_rsp_ready_o),
    .s_rsp_data_i     (s_rsp_data_i)
  );

  // Asynchronous clocks
  initial begin
    clk_cfg_i = 1'b0;
    forever #(CFG_PERIOD_NS/2.0) clk_cfg_i = ~clk_cfg_i;
  end

  initial begin
    clk_core_i = 1'b0;
    forever #(CORE_PERIOD_NS/2.0) clk_core_i = ~clk_core_i;
  end

`ifdef DUMP_FSDB
  initial begin
    $fsdbDumpfile("wave.fsdb");
    $fsdbDumpvars(0, tb_fe_axi_csr_cdc_bridge_smoke);
  end
`endif

  // Independent watchdog timeout
  initial begin
    repeat (WATCHDOG_CYCS) @(posedge clk_cfg_i);
    $display("[FAIL] Watchdog timeout after %0d cfg cycles", WATCHDOG_CYCS);
    $display("[FINISH] FAIL");
    $fatal(1, "Watchdog timeout");
  end

  task automatic axil_write(input logic [7:0] addr, input logic [31:0] data, input logic [1:0] exp_resp);
    logic aw_done, w_done;
    aw_done = 1'b0;
    w_done  = 1'b0;
    @(negedge clk_cfg_i);
    s_axil_awvalid_i = 1'b1;
    s_axil_awaddr_i  = addr;
    s_axil_wvalid_i  = 1'b1;
    s_axil_wdata_i   = data;
    s_axil_wstrb_i   = 4'hF;
    s_axil_bready_i  = 1'b1;
    while (!aw_done || !w_done) begin
      @(posedge clk_cfg_i);
      if (s_axil_awvalid_i && s_axil_awready_o) aw_done = 1'b1;
      if (s_axil_wvalid_i  && s_axil_wready_o)  w_done  = 1'b1;
      @(negedge clk_cfg_i);
      if (aw_done) s_axil_awvalid_i = 1'b0;
      if (w_done)  s_axil_wvalid_i  = 1'b0;
    end
    while (!s_axil_bvalid_o) @(posedge clk_cfg_i);
    if (s_axil_bresp_o !== exp_resp) begin
      $display("[FAIL] AXIL WR addr=%02h expected resp=%0b got=%0b", addr, exp_resp, s_axil_bresp_o);
      err_cnt++;
    end
    @(posedge clk_cfg_i);
    @(negedge clk_cfg_i);
    s_axil_bready_i = 1'b0;
  endtask

  task automatic axil_read(input logic [7:0] addr, output logic [31:0] data, input logic [1:0] exp_resp);
    @(negedge clk_cfg_i);
    s_axil_arvalid_i = 1'b1;
    s_axil_araddr_i  = addr;
    s_axil_rready_i  = 1'b1;
    do begin
      @(posedge clk_cfg_i);
    end while (!s_axil_arready_o);
    @(negedge clk_cfg_i);
    s_axil_arvalid_i = 1'b0;
    while (!s_axil_rvalid_o) @(posedge clk_cfg_i);
    data = s_axil_rdata_o;
    if (s_axil_rresp_o !== exp_resp) begin
      $display("[FAIL] AXIL RD addr=%02h expected resp=%0b got=%0b", addr, exp_resp, s_axil_rresp_o);
      err_cnt++;
    end
    @(posedge clk_cfg_i);
    @(negedge clk_cfg_i);
    s_axil_rready_i = 1'b0;
  endtask

  initial begin
    logic [31:0] rdata;
    err_cnt          = 0;
    rx_cnt           = 0;
    scan_en_i        = 1'b0;
    rst_cfg_ni       = 1'b0;
    rst_core_ni      = 1'b0;
    s_axil_awvalid_i = 1'b0;
    s_axil_awaddr_i  = '0;
    s_axil_wvalid_i  = 1'b0;
    s_axil_wdata_i   = '0;
    s_axil_wstrb_i   = '0;
    s_axil_bready_i  = 1'b0;
    s_axil_arvalid_i = 1'b0;
    s_axil_araddr_i  = '0;
    s_axil_rready_i  = 1'b0;
    m_cmd_ready_i    = 1'b0;
    s_rsp_valid_i    = 1'b0;
    s_rsp_data_i     = '0;

    // 1. Reset assertion & valid==0 checks
    repeat (6) @(posedge clk_cfg_i);
    if (s_axil_bvalid_o !== 1'b0 || s_axil_rvalid_o !== 1'b0 || m_cmd_valid_o !== 1'b0 || irq_o !== 1'b0) begin
      $display("[FAIL] Valid or IRQ non-zero during reset");
      err_cnt++;
    end

    @(negedge clk_cfg_i);
    rst_cfg_ni = 1'b1;
    @(negedge clk_core_i);
    rst_core_ni = 1'b1;
    repeat (8) @(posedge clk_cfg_i);
    $display("[INFO] Reset release verified.");

    // 2. AXI4-Lite CSR loopback, STATUS & empty RSP SLVERR
    axil_write(8'h00, 32'h0000_0001, 2'b00); // enable=1, cg_en=0
    axil_read(8'h00, rdata, 2'b00);
    if (rdata !== 32'h0000_0001) begin
      $display("[FAIL] CTRL readback mismatch: expected 00000001 got %08h", rdata);
      err_cnt++;
    end
    axil_read(8'h04, rdata, 2'b00);
    if (rdata[1:0] !== 2'b01) begin
      $display("[FAIL] STATUS expected cmd_ready=1 rsp_valid=0, got %02b", rdata[1:0]);
      err_cnt++;
    end
    axil_read(8'h0C, rdata, 2'b10); // Empty RSP FIFO must return SLVERR
    $display("[INFO] AXI4-Lite CSR checks passed.");

    // 3. Cross-clock-domain async command FIFO with backpressure stability
    axil_write(8'h08, 32'hDEAD_0001, 2'b00);
    axil_write(8'h08, 32'hBEEF_0002, 2'b00);
    axil_write(8'h08, 32'hCAFE_0003, 2'b00);

    // Wait for first command while holding m_cmd_ready_i = 0
    while (!m_cmd_valid_o) @(posedge clk_core_i);
    repeat (5) begin
      @(posedge clk_core_i);
      if (m_cmd_valid_o !== 1'b1 || m_cmd_data_o !== 32'hDEAD_0001) begin
        $display("[FAIL] Backpressure stability violated: valid=%0b data=%08h", m_cmd_valid_o, m_cmd_data_o);
        err_cnt++;
      end
    end

    // Drain all 3 commands across CDC boundary
    @(negedge clk_core_i);
    m_cmd_ready_i = 1'b1;
    while (rx_cnt < 3) begin
      @(posedge clk_core_i);
      if (m_cmd_valid_o && m_cmd_ready_i) begin
        rx_cmds[rx_cnt] = m_cmd_data_o;
        rx_cnt++;
      end
    end
    @(negedge clk_core_i);
    m_cmd_ready_i = 1'b0;

    if (rx_cmds[0] !== 32'hDEAD_0001 || rx_cmds[1] !== 32'hBEEF_0002 || rx_cmds[2] !== 32'hCAFE_0003) begin
      $display("[FAIL] Command FIFO mismatch: %08h %08h %08h", rx_cmds[0], rx_cmds[1], rx_cmds[2]);
      err_cnt++;
    end
    $display("[INFO] Async command FIFO & backpressure stability verified.");

    // 4. Response path (500 MHz -> 200 MHz), IRQ assertion, readback & W1C clear
    @(negedge clk_core_i);
    s_rsp_valid_i = 1'b1;
    s_rsp_data_i  = 32'h1234_5678;
    do begin
      @(posedge clk_core_i);
    end while (!s_rsp_ready_o);
    @(negedge clk_core_i);
    s_rsp_valid_i = 1'b0;

    while (!irq_o) @(posedge clk_cfg_i);
    axil_read(8'h0C, rdata, 2'b00);
    if (rdata !== 32'h1234_5678) begin
      $display("[FAIL] Response FIFO mismatch: expected 12345678 got %08h", rdata);
      err_cnt++;
    end

    // Allow Gray-code empty sync to propagate, then W1C IRQ_STATUS[0]
    repeat (6) @(posedge clk_cfg_i);
    axil_write(8'h10, 32'h0000_0001, 2'b00);
    repeat (2) @(posedge clk_cfg_i);
    if (irq_o !== 1'b0) begin
      $display("[FAIL] irq_o failed to clear after W1C");
      err_cnt++;
    end
    $display("[INFO] Response async FIFO, IRQ, and W1C clear verified.");

    if (err_cnt == 0) begin
      $display("[FINISH] PASS");
    end else begin
      $display("[FINISH] FAIL (err_cnt=%0d)", err_cnt);
      $fatal(1, "Smoke test failed");
    end
    $finish;
  end

endmodule
