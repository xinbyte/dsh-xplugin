// Intentional NEGATIVE fixture: combinational loop.
module bad_comb_cycle (
  input  logic en_i,
  output logic y_o
);
  logic a, b;
  assign a = b & en_i;
  assign b = ~a;
  assign y_o = a;
endmodule
