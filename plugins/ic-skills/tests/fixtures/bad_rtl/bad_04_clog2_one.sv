// Intentional NEGATIVE fixture: AP-04 unguarded $clog2(1) producing [-1:0].
module bad_clog2_one #(
  parameter int unsigned DEPTH = 1
) (
  input  logic [$clog2(DEPTH)-1:0] idx_i,
  output logic [$clog2(DEPTH)-1:0] idx_o
);
  assign idx_o = idx_i;
endmodule
