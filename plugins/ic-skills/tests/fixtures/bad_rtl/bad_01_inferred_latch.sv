// Intentional NEGATIVE fixture: AP-01 inferred latch in always_comb.
module bad_latch (
  input  logic sel_i,
  input  logic d_i,
  output logic q_o
);
  always_comb begin
    if (sel_i) begin
      q_o = d_i;
    end
  end
endmodule
