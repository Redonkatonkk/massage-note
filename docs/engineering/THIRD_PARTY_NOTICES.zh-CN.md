# 第三方代码声明

**[English](THIRD_PARTY_NOTICES.md)** | **简体中文**

## shadcn/ui

成员工具栏 [`members-toolbar.tsx`](../../apps/web/app/manage/members-toolbar.tsx) 基于 [shadcn/ui 的 DataTableToolbar](https://github.com/shadcn-ui/ui/blob/main/apps/v4/app/%28app%29/examples/tasks/components/data-table-toolbar.tsx) 改写，保留搜索、状态/角色筛选和重置的组合结构，适配本项目原生表单和 CSS。新增与状态确认表单参考 [Sheet](https://github.com/shadcn-ui/ui/blob/main/apps/v4/registry/new-york-v4/ui/sheet.tsx) 的头部、内容及底部操作分区，采用原生 dialog 实现；日常编辑现位于选中员工详情。未引入上游组件依赖。保留原因：改写仍有上游版权归属，MIT 要求随代码保留许可声明。

全站布局还研究了 Radix Themes、Cal 和 Twenty 的公开源码，仅借鉴层级与组织原则；具体文件与版本见 [UI 设计](UI_DESIGN.zh-CN.md)。

来源核对日期：2026-10-02。上游 [MIT 许可证](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md) 全文如下：

```text
MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## VFX-JS 与 GL Transitions

记工保存和删除使用固定版本 `1.1.0` 的 `@vfx-js/core`，仅在浏览器打开记工或删除入口时按需加载；保存转场使用本项目自有着色器，仅下方焚烧着色器改写自 GL Transitions。VFX-JS 采用 MIT 许可，版权为 (c) 2020-present The VFX-JS developers；完整上游许可随静态资源提供于 [vfx-js.txt](../../apps/web/public/licenses/vfx-js.txt)。保留原因：部署的 Web 资源必须保留依赖的署名和许可声明。

[焚烧着色器](../../apps/web/lib/work-record-burn-shader.ts) 改写自 [BurnThrough.glsl](https://github.com/gl-transitions/gl-transitions/blob/master/transitions/BurnThrough.glsl)，作者为 `liubailin2020@gmail.com`，噪声基于 Morgan McGuire 的工作。GL Transitions 版权为 (c) 2017-present gl-transitions contributors，该着色器头部明确采用 MIT 许可；改写增加自下向上的场、透明目标、焦化／余烬分区与 VFX-JS uniform 参数。完整许可及署名随静态资源提供于 [gl-transitions.txt](../../apps/web/public/licenses/gl-transitions.txt)。来源核对：2026-10-27。保留原因：改写着色器仍源于上游代码，分发资源时必须附带其许可。

<a id="ios-app-libraries"></a>

## iOS App 使用的库

原生 [iOS App](../../apps/ios/README.zh-CN.md) 通过 Swift Package Manager 链接七个开源库，未作修改，随 App 二进制一起分发。版本锁定在 [`Package.resolved`](../../apps/ios/Packages/MassageNoteKit/Package.resolved)，这些库自身依赖的包也锁定在同一文件中，各包附带各自的许可。来源核对：2026-12-18。

| 库 | 版本 | 许可 | 版权 | 用途 |
| --- | --- | --- | --- | --- |
| [firebase-ios-sdk](https://github.com/firebase/firebase-ios-sdk)，只用 `FirebaseAuth` | 13.3.0 | Apache-2.0 | Google LLC | 手机号验证码登录、密码登录换令牌（`MNAuth`） |
| [Alamofire](https://github.com/Alamofire/Alamofire) | 5.12.2 | MIT | (c) 2014-2022 Alamofire Software Foundation | HTTP 请求、令牌刷新、上传（`MNNetworking`） |
| [SimpleKeychain](https://github.com/auth0/SimpleKeychain) | 1.4.0 | MIT | (c) 2022 Auth0, Inc. | 在钥匙串保存会话（`MNAuth`） |
| [swift-dependencies](https://github.com/pointfreeco/swift-dependencies) | 1.17.2 | MIT | (c) 2022 Point-Free, Inc. | 依赖注入与测试替身（网络、数据和功能模块） |
| [HorizonCalendar](https://github.com/airbnb/HorizonCalendar) | 2.0.0 | Apache-2.0 | (c) 2020 Airbnb, Inc. | 月历（`MNSharedUI`） |
| [PopupView](https://github.com/exyte/PopupView) | 5.0.11 | MIT | (c) 2019 exyte | 提示条与撤销条（`MNSharedUI`） |
| [swift-markdown-ui](https://github.com/gonzalezreal/swift-markdown-ui) | 2.4.1 | MIT | (c) 2020 Guillermo Gonzalez | 助手回复里的 Markdown 和表格（`FeatureAssistant`） |

swift-snapshot-testing 1.19.7（MIT，Point-Free）只在测试目标中运行；XcodeGen、SwiftFormat 和 SwiftLint（均为 MIT）只用于生成、格式化和检查工程；它们都不进入 App。App 尚未分发。第一次构建 TestFlight 或 App Store 版本之前，App 必须展示这些声明，例如放在一个许可页里：MIT 要求在软件副本中保留版权和许可声明，Apache-2.0 要求附上许可证副本。保留原因：App 二进制再分发了这些库，它们的声明必须随之提供。
