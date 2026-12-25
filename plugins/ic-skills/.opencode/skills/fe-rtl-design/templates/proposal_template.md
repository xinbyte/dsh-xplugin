# <模块名> Phase A 实现提案（RTL Design Proposal）

- **对应契约**：`spec.json`
- **语言标准**：IEEE 1800-2017 可综合子集
- **目标模块文件**：`rtl/<module_name>.sv`

## 1. 微架构分解与黄金原语复用
| 子块 | 职责 | 复用原语 / 自研 | 时钟/复位域 |
| :--- | :--- | :--- | :--- |
| `u_skid_in` | 切输入 `ready` 路径 | `prim_skid_buf` | `clk_i` / `rst_ni` |

## 2. 状态机与控制流（如适用）
- 状态枚举：`typedef enum logic [1:0] { ST_IDLE, ST_ACTIVE, ST_DRAIN } state_e;`
- 默认恢复态：`default: state_d = ST_IDLE;`

## 3. 位宽、溢出与参数化安全
- 指针位宽：`localparam int unsigned PTR_W = (DEPTH <= 1) ? 1 : $clog2(DEPTH);`
- 符号性声明：所有比较/加减操作均显式统一 `signed`/`unsigned`。

## 4. P1–P7 写前确认
- [ ] `always_comb` 顶部默认赋值完备（P1）
- [ ] `valid` 握手后更新，复位清零（P2）
- [ ] `case` 含 `default`（P3）
- [ ] 计数器显式边界清零（P4）
- [ ] `valid` 与 `data` 同周期更新（P5）
- [ ] 输出与判断未误用 `*_d`（P6）
- [ ] 复位极性与 `spec.json` 一致（P7）
