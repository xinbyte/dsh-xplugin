// SPDX-License-Identifier: Apache-2.0
// Module: prim_fifo_async
// Description: Cummings-style Gray-code asynchronous FIFO for safe multi-bit
//   clock-domain crossing.
//   Key invariants:
//     1. DEPTH MUST be a power of 2 and >= 2 (ADDR_W >= 1).
//     2. Binary-to-Gray conversion is REGISTERED in the source clock domain
//        BEFORE crossing into the destination 2-FF synchronizer (no glitches).
//     3. Full condition compares inverted top two MSBs of synchronized read
//        Gray pointer: {~wq2_rptr_gray[ADDR_W:ADDR_W-1], wq2_rptr_gray[ADDR_W-2:0]}.
//     4. SDC MUST constrain Gray pointer paths with set_max_delay -datapath_only
//        bounded by the minimum of source/destination clock periods.

module prim_fifo_async #(
  parameter int unsigned DATA_WIDTH = 32,
  parameter int unsigned ADDR_W     = 3   // DEPTH = 2**ADDR_W (minimum 2 => ADDR_W >= 1)
) (
  input  logic                  wclk_i,
  input  logic                  wrst_ni,
  input  logic                  wvalid_i,
  output logic                  wready_o,
  input  logic [DATA_WIDTH-1:0] wdata_i,

  input  logic                  rclk_i,
  input  logic                  rrst_ni,
  output logic                  rvalid_o,
  input  logic                  rready_i,
  output logic [DATA_WIDTH-1:0] rdata_o
);

  localparam int unsigned DEPTH = 1 << ADDR_W;
  localparam int unsigned PTR_W = ADDR_W + 1;

  logic [DATA_WIDTH-1:0] mem_q [DEPTH];

  logic [PTR_W-1:0] wbin_q, wbin_next;
  logic [PTR_W-1:0] wgray_q, wgray_next;
  logic [PTR_W-1:0] wq2_rgray;
  logic             wfull_q, wfull_next;
  logic             winc;

  logic [PTR_W-1:0] rbin_q, rbin_next;
  logic [PTR_W-1:0] rgray_q, rgray_next;
  logic [PTR_W-1:0] rq2_wgray;
  logic             rempty_q, rempty_next;
  logic             rinc;

  // Registered read-pointer Gray code synchronized into write clock domain.
  prim_flop_2sync #(
    .WIDTH     (PTR_W),
    .STAGES    (2),
    .RESET_VAL ('0)
  ) u_sync_r2w (
    .clk_i  (wclk_i),
    .rst_ni (wrst_ni),
    .d_i    (rgray_q),
    .q_o    (wq2_rgray)
  );

  // Registered write-pointer Gray code synchronized into read clock domain.
  prim_flop_2sync #(
    .WIDTH     (PTR_W),
    .STAGES    (2),
    .RESET_VAL ('0)
  ) u_sync_w2r (
    .clk_i  (rclk_i),
    .rst_ni (rrst_ni),
    .d_i    (wgray_q),
    .q_o    (rq2_wgray)
  );

  // Write domain logic.
  assign wready_o   = ~wfull_q;
  assign winc       = wvalid_i & wready_o;
  assign wbin_next  = wbin_q + PTR_W'(winc);
  assign wgray_next = (wbin_next >> 1) ^ wbin_next;

  // Full check: invert top two MSBs of synchronized Gray pointer.
  generate
    if (ADDR_W == 1) begin : gen_full_aw1
      assign wfull_next = (wgray_next == ~wq2_rgray);
    end else begin : gen_full_awn
      assign wfull_next = (wgray_next == {~wq2_rgray[ADDR_W:ADDR_W-1], wq2_rgray[ADDR_W-2:0]});
    end
  endgenerate

  always_ff @(posedge wclk_i or negedge wrst_ni) begin
    if (!wrst_ni) begin
      wbin_q  <= '0;
      wgray_q <= '0;
      wfull_q <= 1'b0;
    end else begin
      wbin_q  <= wbin_next;
      wgray_q <= wgray_next;
      wfull_q <= wfull_next;
    end
  end

  always_ff @(posedge wclk_i) begin
    if (winc) begin
      mem_q[wbin_q[ADDR_W-1:0]] <= wdata_i;
    end
  end

  // Read domain logic (show-ahead / FWFT output).
  assign rvalid_o    = ~rempty_q;
  assign rinc        = rvalid_o & rready_i;
  assign rbin_next   = rbin_q + PTR_W'(rinc);
  assign rgray_next  = (rbin_next >> 1) ^ rbin_next;
  assign rempty_next = (rgray_next == rq2_wgray);
  assign rdata_o     = mem_q[rbin_q[ADDR_W-1:0]];

  always_ff @(posedge rclk_i or negedge rrst_ni) begin
    if (!rrst_ni) begin
      rbin_q   <= '0;
      rgray_q  <= '0;
      rempty_q <= 1'b1;
    end else begin
      rbin_q   <= rbin_next;
      rgray_q  <= rgray_next;
      rempty_q <= rempty_next;
    end
  end

endmodule
