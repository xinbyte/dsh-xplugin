// Intentional NEGATIVE fixture: AP-09 combinational clock gating.
module bad_comb_clk_gate (
  input  logic clk_i,
  input  logic en_i,
  output logic gclk_o
);
  assign gclk_o = clk_i & en_i;
endmodule
