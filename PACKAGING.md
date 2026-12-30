# 网页、Windows、Android 与 iOS 构建

封装层位于 `packaging/`，不会改变浏览器版游戏规则。三个应用平台共用构建生成的 `www/` 离线资源。

封装版会识别本机未完成的 v0.2.0 存档，并用随包附带的旧版规则继续该对局；旧局结束或明确放弃后会重新载入 v0.7.0，新开的对局均使用新版规则。未知版本或损坏的存档不会自动删除，可在大厅手动放弃。普通网页版不使用此跨版本存档入口。

## 安装依赖与测试

```powershell
npm install --prefix packaging
npm test --prefix packaging
```

## Windows x64

开发运行：

```powershell
npm run desktop:dev --prefix packaging
```

生成安装版和便携版：

```powershell
npm run desktop:dist --prefix packaging
```

产物位于 `packaging/release/windows/`。演示版未进行商业代码签名，Windows 可能显示 SmartScreen 提示。

## Android APK

需要 Node.js 22+、JDK 21 和 Android SDK 36：

```powershell
npm run android:prepare --prefix packaging
cd packaging/android
./gradlew assembleDebug
```

APK 位于 `packaging/android/app/build/outputs/apk/debug/app-debug.apk`。应用锁定横屏、最低支持 Android 7/API 24，使用测试签名且不申请网络权限。

## iOS 17+ 横屏版

使用 Node 24 和 macOS 上的 Xcode。执行 `npm run ios:prepare` 可生成并同步 `packaging/ios/App/App.xcodeproj`。生成目录不入库。真机开发请在 Xcode 的 Signing & Capabilities 中选择自己的 Team，按需修改 Bundle Identifier，再选择设备运行。

- `iOS-Unsigned.ipa` 为真机构建，需使用有效证书和匹配的描述文件签名。未签名包无法直接安装或上传 TestFlight。
- `iOS-Simulator.zip` 解压后，在 Mac 上启动 iOS 17+ 模拟器，把 App.app 拖入模拟器，或执行 `xcrun simctl install booted App.app`。

## 发布

GitHub Actions 在主分支的 `release: ` 提交或版本标签触发时构建离线网页、两个 EXE、测试 APK、未签名 IPA 和模拟器 ZIP，附带 SHA-256 校验文件。
