// SPDX-License-Identifier: Apache-2.0
// Module: prim_rr_arbiter
// Description: Starvation-free round-robin arbiter using masked double-priority
//   selection. Safe for NUM_REQ == 1 ($clog2 protection).

module prim_rr_arbiter #(
  parameter int unsigned NUM_REQ = 4,
  localparam int unsigned IDX_W  = (NUM_REQ <= 1) ? 1 : $clog2(NUM_REQ)
) (
  input  logic               clk_i,
  input  logic               rst_ni,
  input  logic [NUM_REQ-1:0] req_i,
  input  logic               ready_i,
  output logic               gnt_valid_o,
  output logic [NUM_REQ-1:0] gnt_o,
  output logic [IDX_W-1:0]   gnt_idx_o
);

  logic [NUM_REQ-1:0] mask_q, mask_d;
  logic [NUM_REQ-1:0] masked_req;
  logic [NUM_REQ-1:0] gnt_masked;
  logic [NUM_REQ-1:0] gnt_unmasked;
  logic [NUM_REQ-1:0] gnt_sel;
  logic               any_masked;

  assign masked_req   = req_i & mask_q;
  assign any_masked   = |masked_req;
  assign gnt_masked   = masked_req & (~masked_req + NUM_REQ'(1));
  assign gnt_unmasked = req_i & (~req_i + NUM_REQ'(1));
  assign gnt_sel      = any_masked ? gnt_masked : gnt_unmasked;

  assign gnt_valid_o = |req_i;
  assign gnt_o       = gnt_valid_o ? gnt_sel : '0;

  always_comb begin
    gnt_idx_o = '0;
    for (int unsigned i = 0; i < NUM_REQ; i++) begin
      if (gnt_sel[i]) begin
        gnt_idx_o = IDX_W'(i);
      end
    end
  end

  always_comb begin
    mask_d = mask_q;
    if (gnt_valid_o && ready_i) begin
      // Allow only indices strictly higher than the granted index next cycle.
      if (gnt_sel[NUM_REQ-1]) begin
        mask_d = '1;
      end else begin
        mask_d = ~((gnt_sel << 1) - NUM_REQ'(1));
      end
    end
  end

  always_ff @(posedge clk_i or negedge rst_ni) begin
    if (!rst_ni) begin
      mask_q <= '1;
    end else begin
      mask_q <= mask_d;
    end
  end

endmodule
