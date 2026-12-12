# GitHub 上传前检查报告

- 项目：B站账号切换 v1.0.1
- 日期：2026-12-12，Asia/Shanghai
- 发布目标：`moying32/bilibili-switcher`，公开首发，分支 `main`
- 代码基线：本报告所在的 `main` 首发提交
- 结论：**PASS**

## 检查范围和结果

| 检查项 | 结果 | 证据与说明 |
| --- | --- | --- |
| 凭据、隐私和内部内容 | 通过 | 使用 `github-preflight` 扫描工作区及暂存快照，零敏感凭据命中。MIT 的版权署名是经确认的公开 GitHub 用户名。源码没有真实账号、Cookie、浏览器数据或内部文档。 |
| 路径和网络 | 通过 | 扩展源码没有硬编码本机或内网路径，登录验证直接请求 B 站 HTTPS 接口。 |
| 临时文件和发布集合 | 通过 | 发布集合为 8 个文本文件。ZIP、视频、视频生成源码和本地测试产物位于发布目录之外。 |
| 体积及二进制 | 通过 | 扫描无大对象、二进制、跳过项或读取错误。 |
| README | 通过 | 说明源码安装、使用、更新、权限、数据和 ChatGPT 的参与，许可证链接指向仓库内的 `LICENSE`。 |
| 许可证与第三方素材 | 通过 | 采用 MIT，版权署名 `moying32`，许可证正文取自 GitHub 的 MIT 模板接口。仓库无捆绑的第三方依赖包或媒体素材。 |
| 构建与测试 | 通过 | 源码直接加载，无构建步骤。`node --check background.js`、`node --check popup.js` 均通过。本地模拟覆盖保存、切换、验证异常及回滚。 |
| 拟推送历史 | 通过 | 只推送 `main` 的单个首发提交。提交树与已复查的暂存快照一致，提交使用 GitHub no-reply 邮箱。 |

## 已执行变更

- `README.md` 增补安装、使用、故障处理、数据说明与制作署名。
- `LICENSE` 加入经确认的 MIT 许可证。
- `OPEN_SOURCE_CHECK.md` 记录首发范围和核验结果。

## 可复现检查

- Python 3.14.7 运行 `scan_snapshot.py --root <扩展目录> --output <目录外的扫描文件>`，分别检查首次工作区和最终暂存快照。
- Node.js v24.21.0 执行两项 JavaScript 语法检查，并运行仓库外的合成账号模拟测试。
- 用 `git ls-files --stage` 检查发布集合，用 `git write-tree` 和 `git rev-parse HEAD^{tree}` 核对提交内容，用 `git rev-list --count main` 验证首发历史范围。

## 阻塞与局限

发布前无待处理事项。真实 B 站账号的端到端登录和切换流程尚未验证。
