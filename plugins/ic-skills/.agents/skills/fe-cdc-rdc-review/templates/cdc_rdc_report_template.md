# CDC / RDC Structural Pre-Signoff Report

- **Top Module**: `<top_module>`
- **Evidence Level**: `L4 STRUCTURAL_CDC_PRECHECK` (does NOT replace commercial SpyGlass / Questa / JasperGold CDC/RDC signoff)
- **Input SHA-256**: `<sha256>` (Read-only integrity: PASS)

## 1. Clock & Reset Domain Matrix (Pass 1 RTL / Pass 2 SDC Reconciled)
| Domain | RTL Clock | SDC Clock | Reset & Bridge | Flop Count | Missing in SDC |
| :--- | :--- | :--- | :--- | :---: | :---: |
| `dom_a` | `clk_a` | `clk_a` | `rst_a_n` (`prim_rst_sync`) | 0 | No |

## 2. Crossing Inventory (7 Legal Mechanisms)
| ID | Source (`file:line`) | Dest (`file:line`) | Signal Type | Mechanism | Evidence Depth |
| :--- | :--- | :--- | :--- | :--- | :--- |
| X01 | `rtl/top.sv:40` | `rtl/top.sv:58` | single-bit level | `two-flop synchronizer` | RTL verified (`prim_flop_2sync`) |

## 3. RDC & SDC Exception Assessment
Record asynchronous reset bridges, independent-reset crossings, and any coarse `set_false_path` findings.

## 4. Findings Register (Designer Sign-Off Ledger)
| ID | Severity | Title | Evidence | Proposed verdict | Engineer Confirmation | Engineer | Date | Resolution |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| C01 | info | Example baseline crossing verified | rtl/top.sv:58 | not CDC | Pending |  |  |  |
