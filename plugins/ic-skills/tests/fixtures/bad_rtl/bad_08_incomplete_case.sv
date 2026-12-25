// Intentional NEGATIVE fixture: AP-01 / AP-13 incomplete case without default.
module bad_incomplete_case (
  input  logic [1:0] sel_i,
  output logic [3:0] y_o
);
  always_comb begin
    case (sel_i)
      2'b00: y_o = 4'h1;
      2'b01: y_o = 4'h2;
      2'b10: y_o = 4'h4;
    endcase
  end
endmodule
