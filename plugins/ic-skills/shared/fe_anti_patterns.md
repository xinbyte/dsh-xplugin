# LLM 写 ASIC RTL 的 15 大致命陷阱与防呆检查表

本文件收录大模型生成可综合 SystemVerilog/ASIC RTL 时最高频、最具破坏性的 15 类静默 Bug（另附写前 P1–P7 自检清单），直接对应 `tests/fixtures/bad_rtl/` 中的反例夹具与各 Skill 的硬门禁规则。

## 15 大致命陷阱黑名单

| ID | 陷阱名称 | 典型错误写法 / 场景 | 真实后果 | 强制防呆规则 / 对应原语 |
| :-: | :--- | :--- | :--- | :--- |
| AP-01 | **隐式锁存器（Inferred Latch）** | `always_comb` 缺少默认赋值或分支漏写；且仅跑 `yosys check` 漏看 `proc` 日志 | 静态时序分析灾难、面积膨胀、仿真综合不一致 | `always_comb` 顶部赋默认值；`fe-synth-readiness` 必须同时扫描 `proc` 日志 |
| AP-02 | **有符号/无符号混算污染** | `logic signed [7:0] a; logic [7:0] b; if (a < b)` 或负数无 `$signed` 算术右移 | 整条表达式静默转成无符号，边界比较与除法全错 | 显式统一符号性；使用 `>>>` 前确认操作数为 `signed` |
| AP-03 | **位宽截断与隐式扩展** | `assign sum = a + b;`（`sum` 与操作数同宽或过窄）；写 `x = 1` 丢位宽 | 高位静默丢弃、溢出回绕难定位 | 显式扩展 `{1'b0, a} + {1'b0, b}`；开启 `verilator` `WIDTHTRUNC`/`WIDTHEXPAND` |
| AP-04 | **`$clog2(1) == 0` 越界** | `logic [$clog2(N)-1:0] idx;` 在 `N=1` 时变成 `logic [-1:0]` | 编译报错或反转向量位序 | `(N <= 1) ? 1 : $clog2(N)` 强制保护 |
| AP-05 | **不可综合语句混入 RTL** | `initial q = 0;`、`#1`、`===`/`!==`、`string`/`queue` 进入综合模块 | 前仿正常、流片网表 X 态传播或综合报错 | 严格遵守 SV-2017 可综合子集；ASIC 寄存器禁止 `initial` 初值 |
| AP-06 | **异步 FIFO 格雷码错误** | 直接同步二进制指针；组合格雷码直接跨时钟域；判满漏取反高两位；非 2 的幂深度 | 亚稳态采样错地址、丢数/重读、回绕错误 | 强制复用 `prim_fifo_async`（源域格雷码打拍 + `{~wq2[N:N-1], wq2[N-2:0]}` + 2 的幂深度） |
| AP-07 | **2-FF 同步器前接组合逻辑** | `prim_flop_2sync u (.d_i(a & b), ...)` 或 `mux` 输出直接送同步器 | 源域毛刺被目的域采样，MTBF 急剧下降 | 同步器输入**必须**直连源时钟域触发器 `*_q` 输出 |
| AP-08 | **多比特总线并行 2-FF 同步** | 多比特计数器/地址/控制字逐位例化 2-FF 同步器（CDC 重汇聚） | 不同比特延迟差 1 拍，目的域采到不存在的非法中间态 | 多比特必须用 Gray 指针/Async FIFO/Req-Ack 握手或 DMUX（带使能保持） |
| AP-09 | **手写组合门控时钟** | `assign gclk = clk & en;` 或在时钟树插入普通组合逻辑 | 时钟毛刺、占空比畸变、破坏后端 CTS 与 Scan 测试 | 强制例化 `prim_icg`（锁存使能 + `scan_en_i` 旁路） |
| AP-10 | **异步复位毛刺与无同步释放** | `assign rst_n = a_rst_n & b_rst_n;` 直连 FF 异步复位脚；未同步释放 | 复位释放瞬间触发器恢复/移除（Recovery/Removal）违例 | 强制经过 `prim_rst_sync`（异步置位、同步释放） |
| AP-11 | **AXI `VALID` 依赖 `READY`** | `assign m_valid = s_valid && m_ready;` | 协议死锁或跨模块组合环 | `VALID` 严禁组合依赖 `READY`；握手前载荷与 `VALID` 保持稳定 |
| AP-12 | **无反压打拍的 `READY` 长组合链** | 多级模块直通 `assign s_ready = m_ready && !stall;` | 关键路径跨多级 IP 爆红，Fmax 塌陷 | 在模块边界或长链处插入 `prim_skid_buf`（1-deep 切时序） |
| AP-13 | **`full_case`/`parallel_case` 滥用** | 添加 `// synopsys full_case parallel_case` 或无证明 `unique0 case` | 综合吞掉默认分支导致前仿与门级网表功能不一致 | 删除综合 pragma；使用完备 `case` + 显式 `default` |
| AP-14 | **跨时钟域粗暴 `set_false_path`** | 对异步 FIFO 指针、握手或未知跨域路径直接写 `set_false_path` | 掩盖真实缺失的同步器，异步总线偏斜失控超 1 拍 | 使用 `set_clock_groups -asynchronous` 声明关系，并对数据总线/格雷码加 `set_max_delay -datapath_only` |
| AP-15 | **工具缺失时伪造 PASS / 越级签核** | 缺少 `slang`/`yosys`/商业 CDC 工具却写“Lint/CDC 已通过” | 错误被带入下游验证与流片，信任度归零 | 诚实输出 `MISSING_TOOL / NOT_RUN`，严格区分 L1–L5 证据等级 |

## 写前 P1–P7 快速自检（Pre-Write Self-Check）

在编写任何时序/控制 RTL 代码前，逐条打勾核查：
1. **P1 赋值完备**：每个 `always_comb` 顶部是否赋予了全部左值信号的默认值？
2. **P2 握手时序**：`valid` 是否严格在握手（`valid && ready`）后才拉低或更新，避免提前 1 拍清零？
3. **P3 FSM 默认态**：`case (state_q)` 是否含 `default` 分支并能安全回到已知状态？
4. **P4 计数器回绕**：非 2 的幂计数器是否显式比较 `== MAX_VAL` 清零，而非依赖隐式溢出？
5. **P5 同步更新**：`valid` 与配套 `data` 是否在同一周期由相同使能条件更新？
6. **P6 现态/次态隔离**：下游或输出逻辑是否误用了 `*_d`（次态组合信号）代替 `*_q`（寄存输出）？
7. **P7 复位极性**：模块内所有 `always_ff` 与子模块例化的复位极性是否与 `spec.json` 完全一致？
