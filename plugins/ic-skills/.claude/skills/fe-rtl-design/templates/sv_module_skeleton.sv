// SPDX-License-Identifier: Apache-2.0
// Phase A Skeleton: <module_name>
// Contract: spec.json

module sample_rtl_block #(
  parameter int unsigned DATA_WIDTH = 32,
  parameter int unsigned DEPTH      = 4,
  //@ WIDTH protect $clog2(1) == 0
  localparam int unsigned PTR_W     = (DEPTH <= 1) ? 1 : $clog2(DEPTH)
) (
  input  logic                  clk_i,
  input  logic                  rst_ni,
  input  logic                  s_valid_i,
  output logic                  s_ready_o,
  input  logic [DATA_WIDTH-1:0] s_data_i,
  output logic                  m_valid_o,
  input  logic                  m_ready_i,
  output logic [DATA_WIDTH-1:0] m_data_o
);

  //@ PRIMITIVE prim_skid_buf: cut ingress ready combinational path
  //@ INVARIANT m_valid_o must never depend combinationally on m_ready_i
  //@ INVARIANT m_valid_o resets to 1'b0 on !rst_ni

  prim_skid_buf #(
    .DATA_WIDTH (DATA_WIDTH)
  ) u_skid_in (
    .clk_i     (clk_i),
    .rst_ni    (rst_ni),
    .s_valid_i (s_valid_i),
    .s_ready_o (s_ready_o),
    .s_data_i  (s_data_i),
    .m_valid_o (m_valid_o),
    .m_ready_i (m_ready_i),
    .m_data_o  (m_data_o)
  );

  // Unused localparam anchor suppressed only when consumer datapath lands in Phase B.
  localparam int unsigned UNUSED_PTR_W_CHECK = PTR_W;
  logic _unused_ok;
  assign _unused_ok = &{1'b0, UNUSED_PTR_W_CHECK[0]};

endmodule
