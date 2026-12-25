# SoC 顶层集成与依赖治理检查清单

1. **依赖锁定**：`Bender.yml` 必须伴随提交 `Bender.lock`；所有 filelist 由 `bender script flist` / `bender script verilator` / `bender script vcs` 自动生成。
2. **FuseSoC 文件集隔离**：`files_rtl`（综合与 Lint）与 `files_tb`（验证）严格分开，严禁测试文件污染前端综合列表。
3. **Emacs AUTOs**：所有 `/*AUTOINST*/`、`/*AUTOWIRE*/`、`/*AUTOREG*/` 块禁止手工修改，CI 跑 `emacs --batch <top.sv> -f verilog-batch-auto` + `git diff --exit-code`。
4. **Tie-off 纪律**：未使用输入端口显式接 `'0` 或安全常量（禁止留空），高有效复位/低有效使能严防接反。
5. **Pinmux 复位安全态**：所有复用 IO 在上电/复位期间必须默认设为高阻输入（Hi-Z）或确定安全输出，避免与板级外设竞争。
6. **IP-XACT 地址段**：借助 `pyipxact-de` MCP 或脚本确认外设基址与窗口大小无重叠、且满足总线对齐要求。
