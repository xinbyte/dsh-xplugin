// Intentional NEGATIVE fixture: AP-03 width truncation.
module bad_width_trunc (
  input  logic [7:0] a_i,
  input  logic [7:0] b_i,
  output logic [3:0] sum_o
);
  assign sum_o = a_i + b_i;
endmodule
