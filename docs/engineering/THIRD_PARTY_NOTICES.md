<a id="第三方代码声明"></a>

# Third Party Code Statement

**English** | **[简体中文](THIRD_PARTY_NOTICES.zh-CN.md)**

## Shadcn/ui

Members toolbar [`members-toolbar.tsx`](../../apps/web/app/manage/members-toolbar.tsx) based on [shadcn/ui DataTableToolbar](https://github.com/shadcn-ui/ui/blob/main/apps/v4/app/%28app%29/examples/tasks/components/data-table-toolbar.tsx) Rewritten, retaining the combined structure of search, status/role filtering and reset, adapting to the native form and CSS of this project. The header, content and bottom operation partitions of the new status confirmation form reference [Sheet](https://github.com/shadcn-ui/ui/blob/main/apps/v4/registry/new-york-v4/ui/sheet.tsx) are implemented using native dialog; daily editing is now located in the selected employee details. No upstream component dependencies are introduced. Reason: Rewrites still retain upstream copyright, and MIT requires that a license statement be retained with the code.

The full site layout also studied the open source code of Radix Themes, Cal and Twenty, only drawing on the principles of hierarchy and organization; see [UI Design](UI_DESIGN.md) for specific files and versions.

Source verification date: 2026-10-02. The full text of the upstream [MIT License](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md) is as follows:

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

## VFX-JS and GL Transitions

Work-record saving and deletion use `@vfx-js/core` pinned to `1.1.0`, loaded on demand in the browser when entry or deletion controls open. The save transition uses the project’s own shader; only the burn shader below derives from GL Transitions. VFX-JS is MIT-licensed, copyright (c) 2020-present The VFX-JS developers. The full upstream license ships at [vfx-js.txt](../../apps/web/public/licenses/vfx-js.txt). Reason: deployed Web assets must retain the dependency's attribution and permission notice.

The [burn shader](../../apps/web/lib/work-record-burn-shader.ts) adapts [BurnThrough.glsl](https://github.com/gl-transitions/gl-transitions/blob/master/transitions/BurnThrough.glsl), authored by `liubailin2020@gmail.com` with noise based on Morgan McGuire's work. GL Transitions is copyright (c) 2017-present gl-transitions contributors; this shader's header explicitly specifies MIT. Adaptations add a bottom-to-top field, transparent destination, char/ember zones and VFX-JS uniforms. The full license and attribution ship at [gl-transitions.txt](../../apps/web/public/licenses/gl-transitions.txt). Source verified: 2026-10-27. Reason: the adapted shader remains upstream-derived code and its license must accompany redistributed assets.

<a id="ios-app-libraries"></a>

## iOS app libraries

The native [iOS app](../../apps/ios/README.md) links seven open-source libraries, unmodified, through Swift Package Manager. They ship inside the app binary. Versions are pinned in [`Package.resolved`](../../apps/ios/Packages/MassageNoteKit/Package.resolved), which also pins the packages these libraries depend on; each package carries its own license. Source verified: 2026-12-18.

| Library | Version | License | Copyright | Used for |
| --- | --- | --- | --- | --- |
| [firebase-ios-sdk](https://github.com/firebase/firebase-ios-sdk), `FirebaseAuth` only | 13.3.0 | Apache-2.0 | Google LLC | Phone-code sign-in and password sign-in tokens (`MNAuth`) |
| [Alamofire](https://github.com/Alamofire/Alamofire) | 5.12.2 | MIT | (c) 2014-2022 Alamofire Software Foundation | HTTP requests, token refresh, uploads (`MNNetworking`) |
| [SimpleKeychain](https://github.com/auth0/SimpleKeychain) | 1.4.0 | MIT | (c) 2022 Auth0, Inc. | Keychain storage of the session (`MNAuth`) |
| [swift-dependencies](https://github.com/pointfreeco/swift-dependencies) | 1.17.2 | MIT | (c) 2022 Point-Free, Inc. | Dependency injection and test doubles (networking, data and feature modules) |
| [HorizonCalendar](https://github.com/airbnb/HorizonCalendar) | 2.0.0 | Apache-2.0 | (c) 2020 Airbnb, Inc. | Month calendar (`MNSharedUI`) |
| [PopupView](https://github.com/exyte/PopupView) | 5.0.11 | MIT | (c) 2019 exyte | Toasts and undo bars (`MNSharedUI`) |
| [swift-markdown-ui](https://github.com/gonzalezreal/swift-markdown-ui) | 2.4.1 | MIT | (c) 2020 Guillermo Gonzalez | Markdown and tables in assistant replies (`FeatureAssistant`) |

swift-snapshot-testing 1.19.7 (MIT, Point-Free) runs only in test targets, and XcodeGen, SwiftFormat and SwiftLint (all MIT) only generate, format and check the project; none of them ships in the app. The app is not distributed yet. Before its first TestFlight or App Store build it must show these notices, for example on a licenses page: MIT requires the copyright and permission notice in copies of the software, and Apache-2.0 requires a copy of the license. Reason: the app binary redistributes the libraries, so their notices must travel with it.
