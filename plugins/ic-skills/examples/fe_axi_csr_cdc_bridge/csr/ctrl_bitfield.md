# `CTRL` Register Bitfield Map (Offset `0x00`, Width 32)

| Field | Bits | Access | Reset | Description |
| :--- | :--- | :---: | :---: | :--- |
| `reserved` | 31:2 | RO | `30'h0` | Reserved (RAZ/WI) |
| `cg_en` | 1 | RW | `1'b1` | Clock gate enable (`prim_icg`) |
| `enable` | 0 | RW | `1'b0` | Core FSM enable (`prim_flop_2sync` to `clk_core_i`) |
