// SPDX-License-Identifier: Apache-2.0
// Standalone Directed Unit Smoke Testbench Template (Zero UVM / VIP deps)
`timescale 1ns/1ps

module tb_smoke_template;

  localparam int unsigned CLK_PERIOD_NS  = 10;
  localparam int unsigned TIMEOUT_CYCLES = 2000;

  logic clk_i;
  logic rst_ni;
  logic s_valid_i;
  logic s_ready_o;
  logic [31:0] s_data_i;
  logic m_valid_o;
  logic m_ready_i;
  logic [31:0] m_data_o;

  int unsigned err_cnt;

  prim_skid_buf #(.DATA_WIDTH(32)) u_dut (
    .clk_i     (clk_i),
    .rst_ni    (rst_ni),
    .s_valid_i (s_valid_i),
    .s_ready_o (s_ready_o),
    .s_data_i  (s_data_i),
    .m_valid_o (m_valid_o),
    .m_ready_i (m_ready_i),
    .m_data_o  (m_data_o)
  );

  initial begin
    clk_i = 1'b0;
    forever #(CLK_PERIOD_NS/2) clk_i = ~clk_i;
  end

`ifdef DUMP_FSDB
  initial begin
    $fsdbDumpfile("wave.fsdb");
    $fsdbDumpvars(0, tb_smoke_template);
  end
`endif

  // Independent watchdog to prevent hung simulations.
  initial begin
    repeat (TIMEOUT_CYCLES) @(posedge clk_i);
    $display("[FAIL] Watchdog timeout after %0d cycles", TIMEOUT_CYCLES);
    $display("[FINISH] FAIL");
    $fatal(1, "Watchdog timeout");
  end

  initial begin
    err_cnt   = 0;
    rst_ni    = 1'b0;
    s_valid_i = 1'b0;
    s_data_i  = 32'h0;
    m_ready_i = 1'b1;

    repeat (4) @(posedge clk_i);
    if (m_valid_o !== 1'b0) begin
      $display("[FAIL] m_valid_o not cleared during reset");
      err_cnt++;
    end

    @(negedge clk_i);
    rst_ni = 1'b1;

    // Directed beat with downstream backpressure check.
    @(negedge clk_i);
    s_valid_i = 1'b1;
    s_data_i  = 32'hA5A5_1234;
    m_ready_i = 1'b0;
    @(posedge clk_i);
    @(negedge clk_i);
    s_valid_i = 1'b0;
    if (m_valid_o !== 1'b1 || m_data_o !== 32'hA5A5_1234) begin
      $display("[FAIL] Expected stalled beat A5A5_1234, got valid=%0b data=%08h", m_valid_o, m_data_o);
      err_cnt++;
    end
    m_ready_i = 1'b1;
    @(posedge clk_i);

    if (err_cnt == 0) begin
      $display("[FINISH] PASS");
    end else begin
      $display("[FINISH] FAIL (err_cnt=%0d)", err_cnt);
      $fatal(1, "Smoke test failed");
    end
    $finish;
  end

endmodule
