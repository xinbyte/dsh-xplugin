// Intentional NEGATIVE fixture: AP-11 AXI valid depends combinationally on ready.
module bad_axi_valid_ready (
  input  logic s_valid_i,
  input  logic m_ready_i,
  output logic m_valid_o
);
  assign m_valid_o = s_valid_i & m_ready_i;
endmodule
