# Google Drive 备份与恢复

Windows 和 Android 在 **设置 → 数据与备份 → Google Drive 备份** 连接同一个 Google 账号。两端都使用手动存档，启动、编辑、退出和恢复联网都不会自动传输数据。

## 从设备 A 切换到设备 B

1. 在 A 点 **覆盖云端存档**，核对账号、数据数量和云端设备后确认。每次上传一个完整的压缩存档，包含笔记正文、任务、设置和媒体引用。只有一个当前存档，旧内容不会合并。
2. 如果有新图片、笔记附件、音乐等原件，在 A 的 **媒体资源** 选全部或一个分类，点 **上传缺失资源**。也可先传媒体再覆盖存档。上传会检查文件内容，跳过云端已有的相同文件。首次核对大量本地文件可能需要一些时间。
3. 在 B 点 **下载云端存档**，核对时间和数量再确认。已有的相同本地文件会尽量复用。未下载的图片保留在正文原位，音乐和图库保留索引。外链仍需原地址可用。
4. 在 B 选择媒体分类，查看未下载清单，点 **下载缺失资源**。如果提示云端缺少文件，请回到 A 补传，再到 B 重试，无需再次覆盖存档。
5. 若选错存档，点 **撤销上次恢复**。每次下载覆盖前只保留一个本机副本，补下载不会替换它。撤销会丢弃恢复后的本机修改，不能撤销云端覆盖。重要数据建议另行导出。

若有无法读取的文件，可以在预检清单中核对所属功能、文件位置和修复建议，选择 **跳过缺失文件，继续备份** 并确认。存档保留笔记、图注和媒体记录，不会删除本机文件。无法识别原件的记录在另一端列为“需重新关联”，修好后重新覆盖存档并上传资源。使用该功能前请更新两端。媒体批量传输会保留成功项，连续三次传输失败会暂停，处理后可再次点击原按钮重试。

如果倒数日的背景图片被移动，备份页会显示倒数日名称、原路径和图库中的同名候选。确认是同一张图后可改用该图，也可以重新选择，或仅在本次存档中跳过缺失背景。跳过不会改动本机倒数日。

请先升级两端。在还没有新版存档时可读取旧版完整备份，旧版独立同步的笔记可能更新，请优先从笔记最完整的设备上传。旧版数据不会自动清理。请勿在两端同时覆盖。单个压缩存档上限为 16 MiB，解压后上限为 64 MiB，单独管理的媒体不计入。

## 维护者一次性配置

1. 在 Google Cloud Console 创建一个项目，并在该项目启用 [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)。
2. 打开 **Google Auth Platform**，填写应用名称和联系邮箱。个人 Google 账号选择 **External（外部）**。保持 **Testing（测试）** 时，在 **Audience → Test users** 加入要用于备份的 Google 账号。在 **Data Access** 添加权限 `https://www.googleapis.com/auth/drive.appdata`。测试授权七天后过期，届时可重新连接。长期使用可在 Audience 查看发布状态和适用的验证要求。
3. 在同一项目的 **Clients** 创建 **Desktop app（桌面应用）** 客户端，下载 OAuth 客户端 JSON，供发版和本机开发配置使用。
4. 在 **Clients** 创建 **Android** 客户端。根据安装的 APK 选择下表中的包名，并填入该 APK 对应签名的 **SHA-1**。Android 客户端创建完成后即可使用，手机上无需导入 JSON。

| 安装的 APK | 包名 | signingReport 中查看 |
| --- | --- | --- |
| 调试版 | `studio.sylunae.workshop.debug` | `Variant: debug` |
| 正式版 | `studio.sylunae.workshop` | `Variant: release` |

在项目根目录用 PowerShell 获取 SHA-1。如果 JDK 和 SDK 已在环境变量里，直接运行最后一行即可。使用项目自带的本地 Android 工具目录时，先运行前两行。

~~~powershell
$env:JAVA_HOME = (Resolve-Path .android-tools/jdk).Path
$env:ANDROID_HOME = (Resolve-Path .android-tools/sdk).Path
.\android\gradlew.bat -p android :app:signingReport
~~~

只有实际安装的构建类型需要配置。正式版签名尚未创建时，先按 [Android 构建说明](android.md) 打包一次，再取 release 的 SHA-1。手机需要可用的 Google Play 服务。

## Windows 发布配置

在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 添加变量 `GOOGLE_DRIVE_DESKTOP_CLIENT_ID` 和 Secret `GOOGLE_DRIVE_DESKTOP_CLIENT_SECRET`，分别填同一项目下 Desktop OAuth JSON 中的 `installed.client_id` 和 `installed.client_secret`。发版流程会校验这两项并将其写入主进程。在 Google Auth Platform 的 **Audience** 将用户类型设为 **External**，并将发布状态切换到 **In production**，让测试名单之外的用户也能授权。用户安装后点击 **连接 Google Drive**，在系统浏览器登录自己的 Google 账号并授权即可。

本机开发和打包可在 `.env.local` 设置 `MAIN_VITE_GOOGLE_DRIVE_CLIENT_ID` 和 `MAIN_VITE_GOOGLE_DRIVE_CLIENT_SECRET`。桌面 OAuth 客户端属于公开客户端。用户授权令牌继续由各自的系统安全存储保存。旧版已有的授权可继续使用，断开后重新连接会使用安装包内置的客户端。若旧客户端属于另一个 Google Cloud 项目，重新连接后将访问新项目的应用专用空间。[Google 桌面 OAuth 说明](https://developers.google.com/identity/protocols/oauth2/native-app)

## OAuth 公开页面

项目提供以下独立页面，主页页脚与「设置 → 关于 → 法律与隐私」均有入口：

- `privacy.html`：隐私权政策。
- `terms.html`：应用服务条款。

运行 `npm run build:web` 后，将整个 `dist/` 发布到你控制的公开 HTTPS 站点（也可放在子目录）。例如站点为 `https://你的域名/`，则在 Google Auth Platform → Branding 填写主页 `https://你的域名/`、隐私权政策 `https://你的域名/privacy.html`、应用服务条款 `https://你的域名/terms.html`。这些是部署后的地址格式，不是已经上线的链接。

两份页面的正文在开发服务器及构建时直接生成到 HTML，无需登录、JavaScript 或本地应用数据库即可阅读；应用内复用同一份文案，通过现有弹窗阅读。静态托管应直接提供两个 HTML 文件，不要将它们重写成应用首页。Electron 构建也包含相同页面，资源使用构建后的相对路径。

发布前确认政策中的提供者（sylunae）、项目反馈入口、数据处理方式与实际部署一致；Google Cloud 的用户支持邮箱应填写你实际维护的邮箱。当前页面提供项目 Issue 作为联系入口，没有虚构联系邮箱。公开页面若另外接入分析、代理或托管日志服务，需要同步补充相应数据处理说明。

在无痕窗口确认这三个 HTTPS 地址无需登录即可访问，再将站点域名加入 Authorized domains，并按 Google 要求完成域名所有权验证。切换 Audience → In production 与品牌验证是不同步骤；页面准备完成不代表已经发布或通过审核。当前 `drive.appdata` 属于非敏感权限，但品牌验证等要求仍以控制台对该项目显示的要求为准。

官方说明：[品牌验证及主页／政策要求](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)、[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)、[应用专用空间权限](https://developers.google.com/workspace/drive/api/guides/appdata)。

## 从测试版切换到正式版

1. 从 [GitHub Releases](https://github.com/sylunae/sylunae-workshop/releases) 下载 Windows 安装包和 Android 正式 APK。Android 正式包使用与旧版相同的签名时，可直接覆盖安装。
2. 在 Windows 正式版点击 **连接 Google Drive**，在系统浏览器登录并授权。开发版和正式版各自保存授权状态。
3. 在原 Google Cloud 项目中为正式包创建 Android 客户端，包名用 `studio.sylunae.workshop`，SHA-1 用正式 APK 的签名值。用同一个 Google 账号连接后，即可查看此前在该项目下上传的备份。OAuth 客户端 JSON 留在本机。

## 第一次备份与验证

从源码测试时，在 Windows 运行 `pnpm dev:desktop`。手机可安装 `pnpm run package:android:debug` 生成的 APK，调试版和正式版使用各自独立的本地数据。

桌面开发版没有配置 `.env.local` 且没有现有授权时，可在 **设置 → 数据与备份 → Google Drive 备份 → 导入桌面 OAuth 配置** 选择同一 Google Cloud 项目下载的 **Desktop app** 客户端 JSON，再点击 **连接 Google Drive**。

1. 在电脑准备一篇含嵌套图片和图注的笔记、一张精选图片、一首本地音乐。只上传存档，手机准备一条可辨认的本地笔记后下载。检查正文、媒体占位和未下载清单。
2. 在电脑仅上传笔记附件，在手机仅下载笔记附件。检查笔记图片可见，音乐和图库仍显示未下载。再在两端选择全部资源，补齐其余文件。重复传输时检查已有内容被跳过。
3. 在手机离线重启，检查原图、音乐、笔记图片。撤销上次恢复，确认手机原笔记回来且不能重复撤销。
4. 交换上传、下载设备，核对同样的流程。模拟断网，检查失败的传输不替换本机数据，并在重新连接后手动重试。

Drive 网页不会显示应用专用空间的文件。官方白噪音请在资源管理中单独下载。

Google 官方说明可参见 [创建 OAuth 客户端](https://developers.google.com/workspace/guides/create-credentials)、[应用专用空间](https://developers.google.com/workspace/drive/api/guides/appdata) 和 [测试用户与授权期限](https://support.google.com/cloud/answer/15549945)。
