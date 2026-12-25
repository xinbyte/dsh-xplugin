// SPDX-License-Identifier: Apache-2.0
// Module: prim_skid_buf
// Description: 1-deep full-throughput valid/ready register slice (skid buffer).
//   Breaks combinational timing paths on BOTH valid/data and ready channels.
//   Strictly obeys AXI rule: m_valid_o NEVER depends combinationally on m_ready_i.

module prim_skid_buf #(
  parameter int unsigned DATA_WIDTH = 32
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

  logic                  skid_valid_q, skid_valid_d;
  logic [DATA_WIDTH-1:0] skid_data_q,  skid_data_d;
  logic                  out_valid_q,  out_valid_d;
  logic [DATA_WIDTH-1:0] out_data_q,   out_data_d;

  logic s_fire;
  logic m_fire;

  assign s_ready_o = ~skid_valid_q;
  assign m_valid_o = out_valid_q;
  assign m_data_o  = out_data_q;

  assign s_fire = s_valid_i & s_ready_o;
  assign m_fire = m_valid_o & m_ready_i;

  always_comb begin
    out_valid_d  = out_valid_q;
    out_data_d   = out_data_q;
    skid_valid_d = skid_valid_q;
    skid_data_d  = skid_data_q;

    if (skid_valid_q) begin
      // Skid occupied: s_ready_o is 0; wait for downstream drain.
      if (m_fire) begin
        out_valid_d  = 1'b1;
        out_data_d   = skid_data_q;
        skid_valid_d = 1'b0;
      end
    end else if (out_valid_q) begin
      if (m_fire) begin
        if (s_fire) begin
          out_valid_d = 1'b1;
          out_data_d  = s_data_i;
        end else begin
          out_valid_d = 1'b0;
        end
      end else if (s_fire) begin
        // Downstream stalled while output holds valid data: capture into skid.
        skid_valid_d = 1'b1;
        skid_data_d  = s_data_i;
      end
    end else begin
      // Buffer completely empty.
      if (s_fire) begin
        out_valid_d = 1'b1;
        out_data_d  = s_data_i;
      end
    end
  end

  always_ff @(posedge clk_i or negedge rst_ni) begin
    if (!rst_ni) begin
      out_valid_q  <= 1'b0;
      out_data_q   <= '0;
      skid_valid_q <= 1'b0;
      skid_data_q  <= '0;
    end else begin
      out_valid_q  <= out_valid_d;
      out_data_q   <= out_data_d;
      skid_valid_q <= skid_valid_d;
      skid_data_q  <= skid_data_d;
    end
  end

endmodule
