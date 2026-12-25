// SPDX-License-Identifier: Apache-2.0
// Module: prim_flop_2sync
// Description: Parameterized multi-stage (default 2-FF) synchronizer for
//   single-bit level signals or registered Gray-code pointers.
//   PRECONDITION: d_i MUST be driven directly by a flip-flop in the source
//   clock domain (never combinational logic).

module prim_flop_2sync #(
  parameter int unsigned WIDTH       = 1,
  parameter int unsigned STAGES      = 2,
  parameter logic [WIDTH-1:0] RESET_VAL = '0
) (
  input  logic             clk_i,
  input  logic             rst_ni,
  input  logic [WIDTH-1:0] d_i,
  output logic [WIDTH-1:0] q_o
);

  (* ASYNC_REG = "TRUE", SHREG_EXTRACT = "NO" *)
  logic [WIDTH-1:0] sync_q [STAGES];

  always_ff @(posedge clk_i or negedge rst_ni) begin
    if (!rst_ni) begin
      for (int unsigned i = 0; i < STAGES; i++) begin
        sync_q[i] <= RESET_VAL;
      end
    end else begin
      sync_q[0] <= d_i;
      for (int unsigned i = 1; i < STAGES; i++) begin
        sync_q[i] <= sync_q[i-1];
      end
    end
  end

  assign q_o = sync_q[STAGES-1];

endmodule
