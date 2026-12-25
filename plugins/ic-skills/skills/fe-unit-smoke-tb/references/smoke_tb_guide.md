# 前端模块级定向冒烟 TB 指南（`fe-unit-smoke-tb`）

## 1. 为什么只做定向冒烟、不做 UVM？
本仓库聚焦数字 IC 前端设计工程师日常自测：用 **< 200 行无依赖纯 SystemVerilog** 快速验证复位释放、基本事务、边界/反压与异常恢复，**绝不**把大型 UVM / 覆盖率收敛验证平台混入前端技能集。

## 2. 必备 5 要素
1. **确定性时钟与复位释放**：显式初始化全部激励信号，并在复位期间断言 `*_valid_o == 0`。
2. **定向基础用例**：至少覆盖 1 次完整写入/读取/计算闭环并校验数据一致性。
3. **边界与反压用例**：至少模拟下游 `ready = 0` 停顿、满/空边界或连续突发场景，确认无丢包/重读。
4. **独立看门狗超时**：使用独立的 `repeat (TIMEOUT_CYCLES)` 或计数器进程，超时打印 `[FAIL] Watchdog timeout` + `[FINISH] FAIL` 并 `$fatal(1)`。
5. **标准结束标记**：通过所有断言后打印 `[FINISH] PASS` 并 `$finish`。

## 3. FSDB 波形导出与 Verdi 秒开
```systemverilog
`ifdef DUMP_FSDB
  initial begin
    $fsdbDumpfile("wave.fsdb");
    $fsdbDumpvars(0, tb_top);
  end
`endif
```
运行后无论 PASS/FAIL，均使用 `run_smoke_tb.py` 打印的命令打开波形：
```bash
verdi -dbdir simv.daidir -ssf wave.fsdb
# 无头 SSH 服务器无 VNC 时：xvfb-run -a verdi -dbdir simv.daidir -ssf wave.fsdb
```

## 4. 失败处理纪律
- 冒烟 FAIL 时，严禁 AI 擅自放宽阈值、删除断言或加长看门狗掩盖死锁；应先打开波形检查触发拍，提供 ≥2 个根因修复选项由工程师拍板。
