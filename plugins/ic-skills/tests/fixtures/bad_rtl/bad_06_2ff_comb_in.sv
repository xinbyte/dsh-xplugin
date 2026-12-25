// Intentional NEGATIVE fixture: AP-07 combinational logic feeding 2-FF synchronizer.
module bad_2ff_comb_in (
  input  logic clk_dst_i,
  input  logic rst_ni,
  input  logic a_i,
  input  logic b_i,
  output logic sync_o
);
  prim_flop_2sync #(.WIDTH(1)) u_sync (
    .clk_i  (clk_dst_i),
    .rst_ni (rst_ni),
    .d_i    (a_i & b_i),
    .q_o    (sync_o)
  );
endmodule
