# Rules: fe-bus-protocol

Authority: `RULES.md` > `SKILL.md` > `references/` & `templates/`. Rule IDs are permanent and never reused.

- **FE-BUS-001 VALID independent of READY**: MUST guarantee that AXI4 / AXI4-Lite / AXI4-Stream / TileLink `*_valid` outputs NEVER depend combinationally on their paired `*_ready` input. Why: creates protocol deadlocks and cross-module combinational loops. Check: inspect logic cone or run `tools/run_primitive_checks.py` (`AP-11-AXI-VALID-READY`).
- **FE-BUS-002 Stability under backpressure**: MUST hold `valid` and all payload/address/control signals unchanged while `valid && !ready` until handshake completes. Why: dropping or mutating stalled beats silently corrupts bus transactions. Check: audit RTL update conditions in compliance table.
- **FE-BUS-003 Zero VALID during reset**: MUST drive every `*_valid` output to `0` while reset is asserted and before the first post-reset clock edge. Why: prevents spurious transactions on reset release. Check: verify reset branch in `always_ff`.
- **FE-BUS-004 Cut long READY chains with skid buffer**: MUST instantiate `primitives/prim_skid_buf.sv` at module boundaries or wherever `ready` crosses more than one combinational hop. Why: unbuffered `ready` chains collapse SoC Fmax. Check: document slice insertion in compliance report.
- **FE-BUS-005 Burst boundary and strobe correctness**: MUST enforce 4KB non-crossing for AXI4 (1KB for AHB), `AxLEN + 1` beat count, exact `WLAST`/`RLAST` alignment, and byte-lane-aligned `WSTRB`/`TKEEP`. Why: crossing address boundaries breaks interconnect decoding. Check: compliance checklist covers all active channels.
- **FE-BUS-006 Protocol-specific hierarchy invariants**: MUST obey APB `IDLE->SETUP->ACCESS` phasing (and `PSTRB=0` on reads), AHB two-cycle `ERROR` response, CHI independent credit pools, and TileLink `A<B<C<D<E` deadlock-free channel ordering. Why: avoids silent fabric hangs. Check: verify against `shared/bus_protocol_rules.md`.
