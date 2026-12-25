// SPDX-License-Identifier: Apache-2.0
// Module: prim_icg
// Description: Technology-independent glitch-free Integrated Clock Gating (ICG)
//   wrapper with DFT scan_en_i bypass. Replace the behavioral model with the
//   target foundry standard-cell ICG (e.g. CKLNQD*) or FPGA BUFGCE for signoff.
//   Uses a negedge-triggered FF in the behavioral model so Yosys `proc` infers
//   zero unintended latches while remaining glitch-free on clk_i transitions.

module prim_icg (
  input  logic clk_i,
  input  logic en_i,
  input  logic scan_en_i,
  output logic gclk_o
);

  logic en_q;

  always_ff @(negedge clk_i) begin
    en_q <= en_i | scan_en_i;
  end

  assign gclk_o = clk_i & en_q;

endmodule
