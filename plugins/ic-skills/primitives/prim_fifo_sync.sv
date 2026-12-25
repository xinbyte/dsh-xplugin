// SPDX-License-Identifier: Apache-2.0
// Module: prim_fifo_sync
// Description: Parameterized synchronous FWFT/show-ahead FIFO with safe
//   $clog2(1) boundary protection. Supports DEPTH >= 1.

module prim_fifo_sync #(
  parameter int unsigned DATA_WIDTH = 32,
  parameter int unsigned DEPTH      = 8,
  localparam int unsigned PTR_W     = (DEPTH <= 1) ? 1 : $clog2(DEPTH),
  localparam int unsigned CNT_W     = $clog2(DEPTH + 1)
) (
  input  logic                  clk_i,
  input  logic                  rst_ni,
  input  logic                  clr_i,
  input  logic                  wvalid_i,
  output logic                  wready_o,
  input  logic [DATA_WIDTH-1:0] wdata_i,
  output logic                  rvalid_o,
  input  logic                  rready_i,
  output logic [DATA_WIDTH-1:0] rdata_o,
  output logic [CNT_W-1:0]      level_o
);

  logic [DATA_WIDTH-1:0] mem_q [DEPTH];
  logic [PTR_W-1:0]      wptr_q, wptr_d;
  logic [PTR_W-1:0]      rptr_q, rptr_d;
  logic [CNT_W-1:0]      cnt_q,  cnt_d;

  logic push;
  logic pop;

  localparam logic [PTR_W-1:0] MAX_PTR = PTR_W'(DEPTH - 1);
  localparam logic [CNT_W-1:0] MAX_CNT = CNT_W'(DEPTH);

  assign wready_o = (cnt_q < MAX_CNT);
  assign rvalid_o = (cnt_q != '0);
  assign rdata_o  = mem_q[rptr_q];
  assign level_o  = cnt_q;

  assign push = wvalid_i & wready_o;
  assign pop  = rvalid_o & rready_i;

  always_comb begin
    wptr_d = wptr_q;
    rptr_d = rptr_q;
    cnt_d  = cnt_q;

    if (clr_i) begin
      wptr_d = '0;
      rptr_d = '0;
      cnt_d  = '0;
    end else begin
      if (push) begin
        wptr_d = (wptr_q == MAX_PTR) ? '0 : (wptr_q + PTR_W'(1));
      end
      if (pop) begin
        rptr_d = (rptr_q == MAX_PTR) ? '0 : (rptr_q + PTR_W'(1));
      end
      case ({push, pop})
        2'b10:   cnt_d = cnt_q + CNT_W'(1);
        2'b01:   cnt_d = cnt_q - CNT_W'(1);
        default: cnt_d = cnt_q;
      endcase
    end
  end

  always_ff @(posedge clk_i or negedge rst_ni) begin
    if (!rst_ni) begin
      wptr_q <= '0;
      rptr_q <= '0;
      cnt_q  <= '0;
      for (int unsigned i = 0; i < DEPTH; i++) begin
        mem_q[i] <= '0;
      end
    end else begin
      wptr_q <= wptr_d;
      rptr_q <= rptr_d;
      cnt_q  <= cnt_d;
      if (push && !clr_i) begin
        mem_q[wptr_q] <= wdata_i;
      end
    end
  end

endmodule
