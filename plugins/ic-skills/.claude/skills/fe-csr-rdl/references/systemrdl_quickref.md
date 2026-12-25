# SystemRDL 2.0 与 PeakRDL 速查参考

## 1. 常用字段访问语义映射

| 硬件惯称 | SystemRDL 属性写法 | 说明 |
| :--- | :--- | :--- |
| **RW** | `sw = rw; hw = r;` | 软件读写，硬件只读配置 |
| **RO (Status)** | `sw = r; hw = w;` | 软件只读，硬件实时更新状态 |
| **WO (Command)** | `sw = w; hw = r; singlepulse;` | 软件写触发单周期脉冲，读回 0 |
| **W1C (IRQ Status)** | `sw = rw; hw = w; onwrite = woclr; hwset;` | 硬件置位、软件写 1 清零 |
| **W0C** | `sw = rw; hw = w; onwrite = wzc;` | 软件写 0 清零 |
| **RC (Clear on Read)** | `sw = r; hw = w; onread = rclr;` | 软件读后硬件自动清零（注意调试读副作用） |
| **External Reg** | `external reg { ... } ext_r;` | 透传 `req/wr/addr/wdata/ack/rdata` 到外部模块或跨时钟桥 |

## 2. 常见 PeakRDL 命令与安装

```bash
python3 -m pip install peakrdl-regblock[cli] peakrdl-cheader peakrdl-html peakrdl-markdown peakrdl-ipxact

# CPU 接口支持：apb3 / apb4 / axi4-lite / passthrough
peakrdl regblock ip_csr.rdl -o out/regblock --cpuif apb4
peakrdl c-header ip_csr.rdl -o out/ip_regs.h
peakrdl html     ip_csr.rdl -o out/html
peakrdl markdown ip_csr.rdl -o out/ip_regs.md
peakrdl ipxact   ip_csr.rdl -o out/ip_ipxact.xml
```

## 3. 资深前端防踩坑清单
- **HW/SW 同拍写冲突**：W1C 中断状态位务必显式说明优先级（通常 `hwset` 高于 `sw woclr`，防止丢中断）。
- **宽于总线位宽的寄存器**：64-bit 计数器跨两个 32-bit 寄存器时必须说明快照锁存机制（shadow latch），防止软件读出撕裂值。
- **跨时钟域配置**：若 `pclk` 与 `core_clk` 异步，配置寄存器需通过静态准稳态约束或 `prim_flop_2sync`/握手桥传递；脉冲寄存器必须过 `prim_pulse_sync`。
