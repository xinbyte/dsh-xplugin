// SPDX-License-Identifier: Apache-2.0
// Module: fe_axi_csr_cdc_bridge
// Description: Reference digital IC front-end IP combining:
//   - AXI4-Lite slave CSR interface (clk_cfg_i domain, 200 MHz)
//   - Dual async Gray-code command/response FIFOs (prim_fifo_async)
//   - Ingress/egress 1-deep skid buffers (prim_skid_buf)
//   - Glitch-free clock gating (prim_icg) + async-assert/sync-deassert resets
//   - 3-stage core control FSM (clk_core_i domain, 500 MHz)
// Contract: examples/fe_axi_csr_cdc_bridge/spec/spec.json

module fe_axi_csr_cdc_bridge #(
  parameter int unsigned DATA_WIDTH  = 32,
  parameter int unsigned ADDR_WIDTH  = 8,
  parameter int unsigned FIFO_ADDR_W = 3
) (
  input  logic                  clk_cfg_i,
  input  logic                  rst_cfg_ni,
  input  logic                  clk_core_i,
  input  logic                  rst_core_ni,
  input  logic                  scan_en_i,

  // AXI4-Lite slave interface (clk_cfg_i domain)
  input  logic                  s_axil_awvalid_i,
  output logic                  s_axil_awready_o,
  input  logic [ADDR_WIDTH-1:0] s_axil_awaddr_i,
  input  logic                  s_axil_wvalid_i,
  output logic                  s_axil_wready_o,
  input  logic [DATA_WIDTH-1:0] s_axil_wdata_i,
  input  logic [3:0]            s_axil_wstrb_i,
  output logic                  s_axil_bvalid_o,
  input  logic                  s_axil_bready_i,
  output logic [1:0]            s_axil_bresp_o,

  input  logic                  s_axil_arvalid_i,
  output logic                  s_axil_arready_o,
  input  logic [ADDR_WIDTH-1:0] s_axil_araddr_i,
  output logic                  s_axil_rvalid_o,
  input  logic                  s_axil_rready_i,
  output logic [DATA_WIDTH-1:0] s_axil_rdata_o,
  output logic [1:0]            s_axil_rresp_o,

  output logic                  irq_o,

  // Core command/response streams (clk_core_i domain)
  output logic                  m_cmd_valid_o,
  input  logic                  m_cmd_ready_i,
  output logic [DATA_WIDTH-1:0] m_cmd_data_o,

  input  logic                  s_rsp_valid_i,
  output logic                  s_rsp_ready_o,
  input  logic [DATA_WIDTH-1:0] s_rsp_data_i
);

  localparam logic [ADDR_WIDTH-1:0] REG_CTRL       = ADDR_WIDTH'(8'h00);
  localparam logic [ADDR_WIDTH-1:0] REG_STATUS     = ADDR_WIDTH'(8'h04);
  localparam logic [ADDR_WIDTH-1:0] REG_CMD_TX     = ADDR_WIDTH'(8'h08);
  localparam logic [ADDR_WIDTH-1:0] REG_RSP_RX     = ADDR_WIDTH'(8'h0C);
  localparam logic [ADDR_WIDTH-1:0] REG_IRQ_STATUS = ADDR_WIDTH'(8'h10);

  localparam logic [1:0] RESP_OKAY   = 2'b00;
  localparam logic [1:0] RESP_SLVERR = 2'b10;

  // --------------------------------------------------------------------------
  // 1. Reset synchronization bridges (async assert, sync deassert)
  // --------------------------------------------------------------------------
  logic rst_cfg_sync_n;
  logic rst_core_sync_n;

  prim_rst_sync #(.STAGES(2)) u_rst_sync_cfg (
    .clk_i  (clk_cfg_i),
    .rst_ni (rst_cfg_ni),
    .rst_no (rst_cfg_sync_n)
  );

  prim_rst_sync #(.STAGES(2)) u_rst_sync_core (
    .clk_i  (clk_core_i),
    .rst_ni (rst_core_ni),
    .rst_no (rst_core_sync_n)
  );

  // --------------------------------------------------------------------------
  // 2. AXI4-Lite CSR registers & handshake (clk_cfg_i domain)
  //    Valid outputs never depend combinationally on ready inputs.
  // --------------------------------------------------------------------------
  logic                  aw_seen_q, aw_seen_d;
  logic [ADDR_WIDTH-1:0] aw_addr_q, aw_addr_d;
  logic                  w_seen_q,  w_seen_d;
  logic [DATA_WIDTH-1:0] w_data_q,  w_data_d;
  logic [3:0]            w_strb_q,  w_strb_d;

  logic                  bvalid_q, bvalid_d;
  logic [1:0]            bresp_q,  bresp_d;
  logic                  rvalid_q, rvalid_d;
  logic [DATA_WIDTH-1:0] rdata_q,  rdata_d;
  logic [1:0]            rresp_q,  rresp_d;

  logic                  ctrl_en_q, ctrl_en_d;
  logic                  ctrl_cg_en_q, ctrl_cg_en_d;
  logic                  irq_rsp_q, irq_rsp_d;
  logic                  irq_drop_q, irq_drop_d;

  logic                  cmd_fifo_wvalid;
  logic                  cmd_fifo_wready;
  logic [DATA_WIDTH-1:0] cmd_fifo_wdata;
  logic                  rsp_fifo_rvalid;
  logic                  rsp_fifo_rready;
  logic [DATA_WIDTH-1:0] rsp_fifo_rdata;

  logic aw_fire;
  logic w_fire;
  logic b_fire;
  logic ar_fire;
  logic r_fire;
  logic wr_commit;

  assign s_axil_awready_o = (~aw_seen_q) & (~bvalid_q);
  assign s_axil_wready_o  = (~w_seen_q)  & (~bvalid_q);
  assign s_axil_bvalid_o  = bvalid_q;
  assign s_axil_bresp_o   = bresp_q;

  assign s_axil_arready_o = ~rvalid_q;
  assign s_axil_rvalid_o  = rvalid_q;
  assign s_axil_rdata_o   = rdata_q;
  assign s_axil_rresp_o   = rresp_q;

  assign aw_fire   = s_axil_awvalid_i & s_axil_awready_o;
  assign w_fire    = s_axil_wvalid_i  & s_axil_wready_o;
  assign b_fire    = bvalid_q         & s_axil_bready_i;
  assign ar_fire   = s_axil_arvalid_i & s_axil_arready_o;
  assign r_fire    = rvalid_q         & s_axil_rready_i;
  assign wr_commit = aw_seen_q & w_seen_q & (~bvalid_q);

  assign irq_o = irq_rsp_q | irq_drop_q;

  always_comb begin
    aw_seen_d       = aw_seen_q;
    aw_addr_d       = aw_addr_q;
    w_seen_d        = w_seen_q;
    w_data_d        = w_data_q;
    w_strb_d        = w_strb_q;
    bvalid_d        = bvalid_q;
    bresp_d         = bresp_q;
    rvalid_d        = rvalid_q;
    rdata_d         = rdata_q;
    rresp_d         = rresp_q;
    ctrl_en_d       = ctrl_en_q;
    ctrl_cg_en_d    = ctrl_cg_en_q;
    irq_rsp_d       = irq_rsp_q;
    irq_drop_d      = irq_drop_q;
    cmd_fifo_wvalid = 1'b0;
    cmd_fifo_wdata  = w_data_q;
    rsp_fifo_rready = 1'b0;

    // Sticky interrupt asserted whenever response FIFO becomes readable.
    if (rsp_fifo_rvalid) begin
      irq_rsp_d = 1'b1;
    end

    if (aw_fire) begin
      aw_seen_d = 1'b1;
      aw_addr_d = s_axil_awaddr_i;
    end
    if (w_fire) begin
      w_seen_d = 1'b1;
      w_data_d = s_axil_wdata_i;
      w_strb_d = s_axil_wstrb_i;
    end

    if (b_fire) begin
      bvalid_d = 1'b0;
    end

    if (wr_commit) begin
      aw_seen_d = 1'b0;
      w_seen_d  = 1'b0;
      bvalid_d  = 1'b1;
      bresp_d   = RESP_OKAY;
      case (aw_addr_q)
        REG_CTRL: begin
          if (w_strb_q[0]) begin
            ctrl_en_d    = w_data_q[0];
            ctrl_cg_en_d = w_data_q[1];
          end
        end
        REG_CMD_TX: begin
          if (cmd_fifo_wready) begin
            cmd_fifo_wvalid = 1'b1;
            cmd_fifo_wdata  = w_data_q;
          end else begin
            irq_drop_d = 1'b1;
            bresp_d    = RESP_SLVERR;
          end
        end
        REG_IRQ_STATUS: begin
          if (w_strb_q[0]) begin
            if (w_data_q[0] && !rsp_fifo_rvalid) begin
              irq_rsp_d = 1'b0;
            end
            if (w_data_q[1]) begin
              irq_drop_d = 1'b0;
            end
          end
        end
        default: begin
          bresp_d = RESP_SLVERR;
        end
      endcase
    end

    if (r_fire) begin
      rvalid_d = 1'b0;
    end

    if (ar_fire) begin
      rvalid_d = 1'b1;
      rresp_d  = RESP_OKAY;
      rdata_d  = '0;
      case (s_axil_araddr_i)
        REG_CTRL: begin
          rdata_d = {{(DATA_WIDTH-2){1'b0}}, ctrl_cg_en_q, ctrl_en_q};
        end
        REG_STATUS: begin
          rdata_d = {{(DATA_WIDTH-2){1'b0}}, rsp_fifo_rvalid, cmd_fifo_wready};
        end
        REG_RSP_RX: begin
          if (rsp_fifo_rvalid) begin
            rdata_d         = rsp_fifo_rdata;
            rsp_fifo_rready = 1'b1;
          end else begin
            rdata_d = '0;
            rresp_d = RESP_SLVERR;
          end
        end
        REG_IRQ_STATUS: begin
          rdata_d = {{(DATA_WIDTH-2){1'b0}}, irq_drop_q, irq_rsp_q};
        end
        default: begin
          rdata_d = '0;
          rresp_d = RESP_SLVERR;
        end
      endcase
    end
  end

  always_ff @(posedge clk_cfg_i or negedge rst_cfg_sync_n) begin
    if (!rst_cfg_sync_n) begin
      aw_seen_q    <= 1'b0;
      aw_addr_q    <= '0;
      w_seen_q     <= 1'b0;
      w_data_q     <= '0;
      w_strb_q     <= '0;
      bvalid_q     <= 1'b0;
      bresp_q      <= RESP_OKAY;
      rvalid_q     <= 1'b0;
      rdata_q      <= '0;
      rresp_q      <= RESP_OKAY;
      ctrl_en_q    <= 1'b0;
      ctrl_cg_en_q <= 1'b1;
      irq_rsp_q    <= 1'b0;
      irq_drop_q   <= 1'b0;
    end else begin
      aw_seen_q    <= aw_seen_d;
      aw_addr_q    <= aw_addr_d;
      w_seen_q     <= w_seen_d;
      w_data_q     <= w_data_d;
      w_strb_q     <= w_strb_d;
      bvalid_q     <= bvalid_d;
      bresp_q      <= bresp_d;
      rvalid_q     <= rvalid_d;
      rdata_q      <= rdata_d;
      rresp_q      <= rresp_d;
      ctrl_en_q    <= ctrl_en_d;
      ctrl_cg_en_q <= ctrl_cg_en_d;
      irq_rsp_q    <= irq_rsp_d;
      irq_drop_q   <= irq_drop_d;
    end
  end

  // --------------------------------------------------------------------------
  // 3. Single-bit level CDC for quasi-static control bits + ICG clock gate
  // --------------------------------------------------------------------------
  logic core_en_sync;
  logic core_cg_en_sync;
  logic core_gclk;
  logic core_activity_en;

  prim_flop_2sync #(.WIDTH(1), .STAGES(2), .RESET_VAL(1'b0)) u_sync_ctrl_en (
    .clk_i  (clk_core_i),
    .rst_ni (rst_core_sync_n),
    .d_i    (ctrl_en_q),
    .q_o    (core_en_sync)
  );

  prim_flop_2sync #(.WIDTH(1), .STAGES(2), .RESET_VAL(1'b1)) u_sync_cg_en (
    .clk_i  (clk_core_i),
    .rst_ni (rst_core_sync_n),
    .d_i    (ctrl_cg_en_q),
    .q_o    (core_cg_en_sync)
  );

  // Enable gated clock whenever dynamic gating disabled or enable is active.
  assign core_activity_en = (~core_cg_en_sync) | core_en_sync;

  prim_icg u_core_icg (
    .clk_i     (clk_core_i),
    .en_i      (core_activity_en),
    .scan_en_i (scan_en_i),
    .gclk_o    (core_gclk)
  );

  // --------------------------------------------------------------------------
  // 4. Dual asynchronous Gray-code FIFOs (command: cfg->core, response: core->cfg)
  // --------------------------------------------------------------------------
  logic                  cmd_fifo_rvalid;
  logic                  cmd_fifo_rready;
  logic [DATA_WIDTH-1:0] cmd_fifo_rdata;

  logic                  rsp_fifo_wvalid;
  logic                  rsp_fifo_wready;
  logic [DATA_WIDTH-1:0] rsp_fifo_wdata;

  prim_fifo_async #(
    .DATA_WIDTH (DATA_WIDTH),
    .ADDR_W     (FIFO_ADDR_W)
  ) u_cmd_fifo_async (
    .wclk_i   (clk_cfg_i),
    .wrst_ni  (rst_cfg_sync_n),
    .wvalid_i (cmd_fifo_wvalid),
    .wready_o (cmd_fifo_wready),
    .wdata_i  (cmd_fifo_wdata),
    .rclk_i   (clk_core_i),
    .rrst_ni  (rst_core_sync_n),
    .rvalid_o (cmd_fifo_rvalid),
    .rready_i (cmd_fifo_rready),
    .rdata_o  (cmd_fifo_rdata)
  );

  prim_fifo_async #(
    .DATA_WIDTH (DATA_WIDTH),
    .ADDR_W     (FIFO_ADDR_W)
  ) u_rsp_fifo_async (
    .wclk_i   (clk_core_i),
    .wrst_ni  (rst_core_sync_n),
    .wvalid_i (rsp_fifo_wvalid),
    .wready_o (rsp_fifo_wready),
    .wdata_i  (rsp_fifo_wdata),
    .rclk_i   (clk_cfg_i),
    .rrst_ni  (rst_cfg_sync_n),
    .rvalid_o (rsp_fifo_rvalid),
    .rready_i (rsp_fifo_rready),
    .rdata_o  (rsp_fifo_rdata)
  );

  // --------------------------------------------------------------------------
  // 5. Core 3-stage control FSM + ingress/egress skid buffers (core_gclk domain)
  // --------------------------------------------------------------------------
  typedef enum logic [1:0] {
    ST_IDLE  = 2'd0,
    ST_FETCH = 2'd1,
    ST_EXEC  = 2'd2,
    ST_RESP  = 2'd3
  } fsm_state_e;

  fsm_state_e            state_q, state_d;
  logic [DATA_WIDTH-1:0] cmd_reg_q, cmd_reg_d;
  logic                  cmd_buf_s_valid;
  logic                  cmd_buf_s_ready;
  logic [DATA_WIDTH-1:0] cmd_buf_s_data;

  always_comb begin
    state_d         = state_q;
    cmd_reg_d       = cmd_reg_q;
    cmd_fifo_rready = 1'b0;
    cmd_buf_s_valid = 1'b0;
    cmd_buf_s_data  = cmd_reg_q;

    case (state_q)
      ST_IDLE: begin
        if (core_en_sync && cmd_fifo_rvalid) begin
          state_d = ST_FETCH;
        end
      end
      ST_FETCH: begin
        if (cmd_fifo_rvalid) begin
          cmd_reg_d       = cmd_fifo_rdata;
          cmd_fifo_rready = 1'b1;
          state_d         = ST_EXEC;
        end else begin
          state_d = ST_IDLE;
        end
      end
      ST_EXEC: begin
        cmd_buf_s_valid = 1'b1;
        cmd_buf_s_data  = cmd_reg_q;
        if (cmd_buf_s_ready) begin
          state_d = ST_RESP;
        end
      end
      ST_RESP: begin
        if (!core_en_sync) begin
          state_d = ST_IDLE;
        end else if (cmd_fifo_rvalid) begin
          state_d = ST_FETCH;
        end else begin
          state_d = ST_IDLE;
        end
      end
      default: begin
        state_d = ST_IDLE;
      end
    endcase
  end

  always_ff @(posedge core_gclk or negedge rst_core_sync_n) begin
    if (!rst_core_sync_n) begin
      state_q   <= ST_IDLE;
      cmd_reg_q <= '0;
    end else begin
      state_q   <= state_d;
      cmd_reg_q <= cmd_reg_d;
    end
  end

  prim_skid_buf #(.DATA_WIDTH(DATA_WIDTH)) u_skid_cmd_out (
    .clk_i     (clk_core_i),
    .rst_ni    (rst_core_sync_n),
    .s_valid_i (cmd_buf_s_valid),
    .s_ready_o (cmd_buf_s_ready),
    .s_data_i  (cmd_buf_s_data),
    .m_valid_o (m_cmd_valid_o),
    .m_ready_i (m_cmd_ready_i),
    .m_data_o  (m_cmd_data_o)
  );

  prim_skid_buf #(.DATA_WIDTH(DATA_WIDTH)) u_skid_rsp_in (
    .clk_i     (clk_core_i),
    .rst_ni    (rst_core_sync_n),
    .s_valid_i (s_rsp_valid_i),
    .s_ready_o (s_rsp_ready_o),
    .s_data_i  (s_rsp_data_i),
    .m_valid_o (rsp_fifo_wvalid),
    .m_ready_i (rsp_fifo_wready),
    .m_data_o  (rsp_fifo_wdata)
  );

endmodule
