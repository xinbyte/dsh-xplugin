// Intentional NEGATIVE fixture: AP-02 signed/unsigned mixed comparison.
module bad_signed_mix (
  input  logic signed [7:0] a_i,
  input  logic        [7:0] b_i,
  output logic              lt_o
);
  assign lt_o = (a_i < b_i);
endmodule
