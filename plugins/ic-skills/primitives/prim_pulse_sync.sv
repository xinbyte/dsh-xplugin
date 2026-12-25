// SPDX-License-Identifier: Apache-2.0
// Module: prim_pulse_sync
// Description: Toggle-based single-bit pulse synchronizer across clock domains.
//   Constraint: minimum spacing between consecutive src_pulse_i assertions MUST
//   exceed 2 destination clock periods to prevent pulse merging/loss.

module prim_pulse_sync #(
  parameter int unsigned STAGES = 2
) (
  input  logic clk_src_i,
  input  logic rst_src_ni,
  input  logic src_pulse_i,
  input  logic clk_dst_i,
  input  logic rst_dst_ni,
  output logic dst_pulse_o
);

  logic src_toggle_q;
  logic dst_toggle_sync;
  logic dst_toggle_d_q;

  always_ff @(posedge clk_src_i or negedge rst_src_ni) begin
    if (!rst_src_ni) begin
      src_toggle_q <= 1'b0;
    end else if (src_pulse_i) begin
      src_toggle_q <= ~src_toggle_q;
    end
  end

  prim_flop_2sync #(
    .WIDTH     (1),
    .STAGES    (STAGES),
    .RESET_VAL (1'b0)
  ) u_toggle_sync (
    .clk_i  (clk_dst_i),
    .rst_ni (rst_dst_ni),
    .d_i    (src_toggle_q),
    .q_o    (dst_toggle_sync)
  );

  always_ff @(posedge clk_dst_i or negedge rst_dst_ni) begin
    if (!rst_dst_ni) begin
      dst_toggle_d_q <= 1'b0;
    end else begin
      dst_toggle_d_q <= dst_toggle_sync;
    end
  end

  assign dst_pulse_o = dst_toggle_sync ^ dst_toggle_d_q;

endmodule
