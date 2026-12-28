# 智能编译

为单文件 C++ 竞赛程序设计的 VS Code 扩展，优先支持 Windows + MSYS2 UCRT64。需要 VS Code 1.90+ 和支持 GNU++23 的 G++。没有运行时 npm 依赖。

## 用法

在扩展面板的「…」菜单中选择「从 VSIX 安装」，选中本地安装包。打开已保存的 `.cpp` 文件，即可使用以下快捷键。

| 快捷键 | 行为 | 命令 ID |
| --- | --- | --- |
| F9 | 停止本窗口中上一次启动的程序，保存并强制编译，不运行 | `smartCompiling.rebuild` |
| F11 | 保存并按需编译。在集成终端运行，重复按键会结束前一次运行 | `smartCompiling.run` |
| Shift+F5 | 取消本扩展的编译或停止正在运行的程序 | `smartCompiling.stop` |

三个命令也可从命令面板的「智能编译」分类调用。编译记录和运行统计在「输出 → 智能编译」，G++ 错误会出现在「问题」面板。运行时支持标准输入、粘贴多行数据和 Ctrl+C。

若已有用户级快捷键调用了其他命令，先删除对应的旧绑定，用户键位的优先级高于扩展。若终端会截获按键，可在用户设置的 `terminal.integrated.commandsToSkipShell` 数组里添加上表中的三个命令 ID。若不想让相关快捷键在其他终端触发，可自定义快捷键的 when 条件。

## 配置

在设置中搜索 `@ext:Tom-watw.smart-compiling`。下面是一组典型的用户设置。

```json
{
  "smartCompiling.compilerArgs": ["-std=gnu++23", "-O2", "-Wall", "-DLOCAL"],
  "smartCompiling.buildMode": "hash",
  "smartCompiling.checkHeaders": true,
  "smartCompiling.timeLimit": 0,
  "smartCompiling.runArgs": [],
  "smartCompiling.clearTerminal": true,
  "smartCompiling.focusTerminal": true
}
```

默认参数为 `-std=gnu++23 -O2 -Wall`。每个参数写成单独的字符串，无须加 shell 引号。可在 `smartCompiling.compilerPath` 指定 G++ 的绝对路径。留空会尝试 C/C++ 插件设置、PATH 和常见 MSYS2 目录。换电脑时要另行安装编译器。Windows 单文件窗口建议使用包含 usr/bin/env.exe 的 MSYS2，其他工具链遇到终端工作目录限制时请打开源文件所在文件夹。

- `outputDirectory`、`workingDirectory` 默认均为源文件目录，支持相对路径、`${fileDirname}` 和 `${workspaceFolder}`。输出为同名 .exe（非 Windows 为 .out），成功编译会替换同名文件。
- `showCompileCommand` 默认关闭。`showCompileTime`、`showRunTime`、`showExitCode` 默认开启。时限单位为毫秒，0 表示不限时，计时包含等待输入和终端调度。
- `hash` 比较源文件、非系统头文件和可执行文件的内容。`timestamp` 比较源码与依赖的修改时间和大小。`always` 每次都编译。切换参数、编译器路径或编译器文件元数据会使缓存失效。缓存保存在扩展的全局存储目录，编译失败不会启动旧程序。
- 依赖来自上次成功构建生成的 GCC `-MMD` 文件，只读取磁盘内容。请先保存修改过的头文件。新增同名头文件改变搜索结果、系统库更新、链接库变化等情况请按 F9。
- 每个 VS Code 窗口同一时刻只管理一个任务，切换文件后按运行键也会结束前一个任务。请避免在多个窗口同时写入同一个输出路径。

## 从源码构建

使用 Node.js 22 和 npm，在仓库根目录执行以下命令。集成测试需要 PATH 中存在 G++，或将 CXX 指向编译器的完整路径。

```sh
npm install
npm test
npm run package
```

主入口在 `src/extension.ts`。编译、缓存、任务调度和原生终端分别在 `src/compiler.ts`、`src/queue.ts` 和 `src/runner.ts`。本项目遵循仓库中的 GPLv3 许可证。

## 编译提示条（v1.1.3）

编译后，代码区左侧的 4 像素提示条用鲜红色（`#FF0000`）表示错误，用黄色（`#667309`）表示警告。同一行优先显示错误，附注不着色。

提示条位于折叠箭头右侧，右边缘紧贴代码区。顶格输入、缩进或水平滚动时，文字和光标都不会占用提示条。提示条不拦截鼠标点击。断点和提示可以同时显示。两者位于同一行时，VS Code 可能会自动加宽左侧栏。

每次实际编译开始时清除原有颜色，编译完成后立即更新。F11 复用已有程序时保留上次结果。取消编译时不显示不完整的结果。

沿用 `smartCompiling.showDiagnosticIcons` 设置，默认开启。关闭后隐藏提示条，不影响「问题」面板。请保持 VS Code 的 `editor.glyphMargin` 开启。

VS Code 的公开接口没有独立的折叠箭头右侧栏位。扩展通过自身图标的样式定位，依赖当前 Monaco 的边栏布局。编辑器升级后定位可能发生变化，扩展不会修改 VS Code 安装文件或用户设置。
