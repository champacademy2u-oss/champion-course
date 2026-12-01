# Lead Center

一个轻量的 Facebook Lead CSV 导入和 1/3/7 天 follow-up 系统。

## CRM 共享密码登录（发布前须完成服务器设置）

`/api/crm-session` 只在 Vercel 服务器端核对 `CRM_SHARED_LOGIN_PASSWORD`。密码不会写入 Git、公开 JavaScript、URL、浏览器储存或 API 日志。验证成功后，服务器为 `CRM_SHARED_ADMIN_UID` 签发带有 `admin=true` 与 `role=crm_shared_admin` 的 Firebase custom token，并建立对应的 `crm_admins/{uid}` 授权文件。Firestore Rules、Email、Zoom、Champ 资料库、客户收据和视频后台都验证同一专用身份。共享管理员在当前浏览器会话内可持续读取数据，不再设定 12 小时的业务层截止；Firebase ID token 仍必须有效，服务器 API 同时执行 token revocation 检查。退出、关闭浏览器会话或管理员撤销身份后，仍需重新输入密码。

上线时必须同时完成：

1. 在 Vercel secret 设置 `CRM_SHARED_LOGIN_PASSWORD`，不要把真实值写入 `.env.vercel.example`。
2. 保持 `CRM_SHARED_ADMIN_UID` 在前后端一致；默认值为 `champ-crm-shared-admin`。
3. 部署本仓库的 `firestore.rules`，否则旧的匿名用户规则仍可能允许绕过登入读取客户资料。
4. 设置 `CRM_SHARED_ALLOWED_ORIGINS` 为实际 CRM 来源；登录接口拒绝没有 Origin 或非白名单来源的请求。
5. 共享密码身份拥有读取、导出、修改、删除以及后台操作权限。所有伙伴共用一个 UID，无法按个人追踪或单独撤权；更换密码时应同时撤销该 UID 的 Firebase refresh tokens。

登录失败会按来源的 HMAC 散列键写入服务器专用 `crm_login_rate_limits`，默认 15 分钟内 5 次失败后暂停 15 分钟；不保存原始 IP。

## 怎么使用

### Preview Leads：2027 营销大会表单报名

管理员可用「导入大会 Lead Form」预览 Meta 原始 CSV／TSV（每批最多 300 行）。只导入明确属于大会的表单，按 Meta Lead ID、电话号码和 Email 核对重复，只新增，不修改 Website 报名或现有跟进资料。名单和手动 CSV 导出的「来源」列显示 `Lead Form` 或 `Website`；云端查重未确认时不会写入。不发送通知。

### Champ 资料库（2026-11-13，本地待发布）

左侧 **Champ 资料库** 集中保存视频、照片和 PDF。支持每批最多 30 个文件，按课程教材、营销素材、品牌资料、活动资料、内部文件分类；可新增或改名分类，编辑资料名称、标签及备注，搜索、按类型筛选、预览和下载原文件。删除只移到回收站，可恢复，不会销毁原件。同名文件分别保存，不覆盖已有文件。视频最大 1 GB，照片 / PDF 最大 50 MB；支持 MP4、MOV、WebM、JPG、PNG、WebP、GIF、AVIF、HEIC、HEIF 和 PDF。HEIC/HEIF 及部分视频编码需下载后以兼容软件打开。

- **云端资料**：`api/champ-library.js` 复用 Firebase 管理员身份及现有 `CRM_ADMIN_UIDS` / 已验证 Google `CRM_ADMIN_EMAILS` 许可，元数据保存在 `champ_library_files` / `champ_library_settings`，原文件保存在现有私有 R2 Bucket 的 `champ-library/` 前缀。未授权者不能列举、修改或取得播放链接；读取链接十分钟有效。直传后由服务器核验实际大小、类型和文件头，成功后才加入资料库。并发编辑采用版本检查；上传或云端保存失败不会回退成本机成功。中断上传保留为不可见的 pending 记录，不会显示为可用资料；本版无自动清理 pending 对象的排程。
- **本机资料**：元数据和 Blob 原文件用 IndexedDB 原子保存，刷新页面后可读取；不是临时对象 URL。只限同一设备、同一浏览器及同一网站地址，清除网站资料会移除文件，应保留原件。与云端资料分开，不会自动迁移或同步。本机模式不需要管理员网络请求。
- **发布准备**：前端入口在 `index.html`，云端地址在 `CHAMP_LIBRARY_CONFIG.apiBaseUrl`。云端 API 经既有 Email Function 分派，不增加生产 Function 数量；`.vercelignore` 仅追加共享校验模块，复用既有 Firebase/R2 环境变量；R2 CORS 须允许实际前端来源使用 PUT / GET / HEAD 及 Content-Type。额外来源可设置 `CHAMP_LIBRARY_ALLOWED_ORIGINS`（默认含 GitHub Pages、champacademy.asia 与本机 4174）；不应启用公共 Bucket。现有公开 Videos 播放系统独立保留。
- **验证**：`node --test test/champ-library.test.mjs`；隔离预览 `node scripts/champ-library-qa-server.mjs`。预览只服务白名单静态文件，移除 Firebase 和真实名单读取。环境禁止监听端口时可加 `--file`，或运行 `node scripts/build-champ-library-preview.mjs` 生成单个离线预览文件（独立 IndexedDB 名称，无云端连接）。生产发布及真实账号上传仍需负责人最终确认。


1. 打开 `http://localhost:4174`，或者直接打开 `index.html`。
2. 在 Facebook Ads Manager / Lead Center 导出 Lead Form CSV。
3. 点击右上角上传按钮，选择 CSV。
4. 系统只会读取 CSV 里的 `full_name / phone_number / email / job_title` 四个栏位，其他 CSV 栏位不会读取也不会保存。
5. 同名客户会自动 merge 成一条记录，空的电话/email/工作会用重复资料补上。
6. Dashboard 会显示今天需要 follow-up 的客户。
7. 点击 `WhatsApp` 会打开 WhatsApp 发送预设文案。
8. 点击 `Email` 会打开你的 email app 并带入标题和内容。
9. 在 Leads 页面先勾选客户，再点击 `Bulk WhatsApp (Selected)`。系统会先显示脱敏名单预览、自动把马来西亚本地 `01...` 号码转换为 `601...`、排除无效与重复号码，并允许在发送前自定义文案和选择一张本机图片。文案编辑器会保留完整 Emoji、提供常用 Emoji 快捷按钮，并在发现损坏字符 `�` 时禁止打开聊天，直到管理员清除并重新插入正确 Emoji。WhatsApp 链接直接使用官方 `api.whatsapp.com/send`，避免 `wa.me` 中转重定向把 Emoji 转成 `�`。确认客户已同意接收信息后，每批最多打开 10 个 WhatsApp 聊天。系统会填入文案，但 WhatsApp 链接不能自动附图；如有图片，先在预览中复制，再到每个聊天粘贴并由管理员亲自检查、按发送。
10. 在 Leads 页面点击 `Create Email Campaign`，会把目前筛选的客户带入 Mailbox；系统不会再用无法追踪个人结果的 BCC。
11. 跟进完成后点击 `Done`，系统会进入下一次 Day 3 或 Day 7 follow-up。
12. 左侧 `Zoom` 页面可以保存每场活动的名称、日期时间、Zoom 报名链接，以及 WhatsApp / Email 通知内容。
13. `Preview Courses` 的自动课程组展开后，可单笔 `DELETE`，也可勾选多位 Lead、使用 `Select all` 和 `DELETE SELECTED` 批量删除；确认后会同步删除 Firestore 记录，云端失败时不会从页面移除。

14. 每个自动课程组有「📇 生成通讯录」按钮，按该组当前全部名单生成 iPhone 可导入的 `.vcf` 文件；空组禁用。下载前显示有效、重复、无效及需核对号码的人数。

## 课程组 iPhone 通讯录

在 `Preview Courses → Automatic Course Groups` 找到课程，点击「生成通讯录」并确认下载。姓名加上 `课程名称｜原姓名`，例如 `引流失败｜原姓名`；备注只记录课程及号码核对提醒。号码按国际格式标准化，同一课程内按手机号去重；缺少或格式无效的号码跳过并显示数量，不猜测更正可疑号码。邮箱、原始跟进备注及其他报名资料不会放入文件。

文件由浏览器在本机生成，不上传到服务器、不写入 Firestore，也不会自动打开聊天或发送消息。将文件 AirDrop 到 iPhone，打开并按提示添加联系人；重复导入可能产生重复联系人。课程标记依靠姓名前缀，不能保证自动建立 iCloud 通讯录列表。文件包含客户姓名和电话，请勿放到公开网站、Git 或共享链接；Git 已忽略 `.vcf`。

## Zoom 报名与双渠道通知

- 公开报名页：`zoom.html`。客户只填写姓名、国际区号手机号码和 Email。
- 管理后台：主系统左侧 `Zoom`。管理员可以建立草稿、发布／关闭活动、查看报名与重新发送。
- 云端接口：`functions/` 内的 Firebase HTTPS Functions。公开接口不会返回 Zoom 链接。
- 自动通知：报名后立即发送，并由排程在开课前 24 小时和 1 小时提醒。
- WhatsApp 使用 Meta 核准模板；Email 使用 Resend。真正发送前需要先完成账号和域名审核。

上线前的 Firebase 设置：

1. 在 Firebase Authentication 启用 Anonymous 与 Google 登录。Anonymous 只用于首次进入；管理员应在 Mailbox 把现有已授权身份绑定到 Google 账号。
2. 在 `functions/` 安装依赖，并依照 `functions/.env.example` 设置非敏感参数。
3. 把管理员浏览器的 Firebase UID 设为 Functions 的 `ZOOM_ADMIN_UIDS`；页面不会显示登录或验证步骤，服务器会在后台静默确认权限。
4. 使用 Firebase Secret Manager 设置 `WHATSAPP_ACCESS_TOKEN`、`WHATSAPP_PHONE_NUMBER_ID` 与 `RESEND_API_KEY`。
5. 在 `config.js` 填入 Firebase App Check 的 reCAPTCHA site key，并把 `APP_CHECK_ENFORCED` 改为 `true`。
6. 部署 Functions 与 `firestore.rules` 后，先用测试活动、测试号码及测试邮箱验证，再发布真实活动。
7. Google Cloud 的预算只能发出告警；系统另以 `DAILY_SEND_LIMIT` 限制每日自动发送次数。

管理员身份绑定 Google 后，同一个 Google 账号在电脑 Chrome 与手机会取得同一 Firebase UID，因此不需要逐一授权浏览器。尚未绑定 Google 的旧浏览器身份，在清除资料或更换设备后仍会失效。

首次启用跨设备管理员登录：

1. 在 Firebase Console 的 Authentication → Sign-in method 启用 Google provider。
2. 用原本已获授权的 Chrome 打开 Mailbox，点击“使用 Google 管理员账号登录”。系统会把现有获授权 UID 绑定到该 Google 账号，不会移动 Leads、Campaign 或报告。
3. 手机打开同一网页，点击相同按钮并选择同一个 Google 账号。系统会取得同一 UID 与权限。
4. 不要在共用手机或电脑保持管理员账号登录；使用完毕可从 Mailbox 退出。

Meta 的两个核准模板都需要依序设置 5 个正文变量：客户姓名、活动名称、日期、时间、Zoom 链接。模板名称分别由 `WHATSAPP_TEMPLATE_CONFIRMATION` 与 `WHATSAPP_TEMPLATE_REMINDER` 指定。

Facebook 留言关键词使用 `ZOOM`。人工私讯链接范例：

`zoom.html?utm_source=facebook&utm_medium=comment&utm_campaign=zoom&keyword=ZOOM`

## 可追踪 Email Campaign

左侧 `Mailbox` 现在是站内 Campaign 中心，并保留一个次要的 Gmail 快捷入口。每位客户会收到独立 Email，系统通过 Resend Email ID 与已签名 webhook 显示：已发送、已送达、已开启（估算）、CTA 已点击、未点击、退信、失败、投诉与退订。

安全寄送流程固定为：

1. 从 Leads、Preview Leads 或 Landing Leads 勾选客户；Ebook Leads 目前没有 Email，因此不会出现。
2. 填写 Campaign 名称、标题、预览文字、正文、CTA 按钮和 HTTPS 链接；可上传一张不超过 50 MB 的 JPG/PNG/WebP 图片，或填写公开的 HTTPS 图片链接，再保存草稿。图片会显示在正文与 CTA 按钮之间；部分收件箱可能阻挡远端图片，因此正文不能只靠图片传达重要信息。大图片可能载入较慢，建议尽量压缩。
3. 先寄到固定的管理员测试邮箱。
4. 审核有效、重复、无效、未同意及永久排除人数。
5. 确认客户已同意接收 Email，再由管理员点击最终发送。
6. 系统每批处理 25 人；关闭页面不会遗失进度，重新打开 Campaign 可继续。
7. 已完成的 Campaign 会保持邮件内容只读以保护历史记录；每天有新报名者时，点击记录旁或查看页内的「追加新收件人」。系统会保留原报告，只把相同 Email 排入尚未寄过的新收件人，并自动排除已经寄过的人。

更换或移除图片会改变 Campaign 内容版本，必须重新保存并寄管理员测试邮件。浏览器把图片分成每块 2 MB，经管理员认证的 API 写入私有 R2，服务器检查格式后合并；因此整张图片可以超过 Vercel Function 的单次请求限制，也不需要额外的 R2 浏览器 CORS 设置。邮件通过公开只读、串流传送的图片地址载入。请勿上传包含客户资料或机密内容的图片。图片 URL 不计入 CTA 点击报告。

没有自有域名时，可暂时把 `EMAIL_FROM` 设为 `Champion Academy <onboarding@resend.dev>`，但系统只允许寄到管理员测试邮箱的测试邮件；不会允许开始真实名单寄送。正式上线前必须先在 Resend 完成自有寄件域名的 SPF/DKIM 验证，把 `EMAIL_FROM` 改为 `Champion Academy <updates@已验证域名>`，并在域名设置启用 Open Tracking 与 Click Tracking。Webhook URL 是：

`https://champion-course-video-room.vercel.app/api/email-webhook`

Webhook 订阅 `email.sent`、`email.delivered`、`email.opened`、`email.clicked`、`email.bounced`、`email.failed`、`email.complained` 与 `email.suppressed`。开启数据会受图片拦截和隐私代理影响，CTA 点击才是主要指标。

Vercel 环境变量参考 `.env.vercel.example`，至少需要：

- `CRM_ADMIN_UIDS`：允许使用 Email Campaign 的 Firebase UID；
- `CRM_ADMIN_EMAILS`：允许跨设备登录的已验证 Google 管理员邮箱；服务器同时验证 `email_verified` 与 Google 登录提供者；
- `RESEND_API_KEY` 与 `RESEND_WEBHOOK_SECRET`；
- `EMAIL_FROM`：例如 `Champion Academy <updates@已验证域名>`；
- `EMAIL_REPLY_TO`：客户点击回复时收到邮件的官方邮箱，可使用 Gmail；
- `EMAIL_TEST_RECIPIENT`：管理员控制的测试邮箱；
- `EMAIL_UNSUBSCRIBE_SECRET`：长随机值，只能保存在 Vercel；
- `EMAIL_DAILY_SEND_LIMIT`：不得高于 Resend 账户的每日额度；
- `EMAIL_ALLOWED_ORIGINS` 与 `PUBLIC_API_BASE_URL`。

Email Campaign、收件人快照、Webhook、退订与发送上限资料都由 Vercel Firebase Admin SDK 存取，Firestore 浏览器规则明确拒绝直接访问。不要把 Resend Key、Webhook Secret、退订 Secret 或客户名单贴进聊天、写入前端或提交 Git。

正式客户寄送前，只使用管理员控制的测试邮箱完成一次送达、开启、CTA 点击和退订测试；部署或真实群发都需要负责人最后明确批准。

### 使用 Gmail API 寄送

如果 EMAIL_PROVIDER=gmail，系统会通过管理员授权的 Gmail 账号逐封寄送，不再调用 Resend。需要在 Google Cloud 启用 Gmail API，建立 OAuth 2.0 Client，并以 gmail.send scope 取得 offline refresh token。服务器端需要设置：

- GMAIL_SENDER_EMAIL：实际寄件 Gmail；
- GMAIL_CLIENT_ID、GMAIL_CLIENT_SECRET 与 GMAIL_REFRESH_TOKEN：只保存在 Vercel；
- EMAIL_TRACKING_SECRET：签署开启像素及 CTA 跳转链接；
- 其余 Campaign、管理员、退订和每日上限变量继续沿用。

Gmail API 只确认 Gmail 已接受发送请求，不提供可靠的收件服务器送达回执。系统自行记录开启（估算）、CTA 点击、未点击和退订；不会在追踪入口保存 IP 或 User-Agent。个人 Gmail 有每日和反垃圾限制，不应把此功能当作大批量营销发送平台。

## 测试

你可以先上传 `sample-facebook-leads.csv` 测试流程。

## Facebook Lead Form 自动同步到 Google Drive

我已经加了一个独立后端：`server.js`。

它会接收 Meta Lead Ads Webhook，有新名单时用 `leadgen_id` 拉完整资料，然后自动追加到 Google Drive 里的 CSV 文件。

快速启动：

```bash
cp .env.example .env
npm install
npm start
```

详细设置看 `FACEBOOK_TO_GOOGLE_DRIVE_SETUP.md`。

## CSV 格式

CSV 只会读取这四个表头：

```csv
full_name,phone_number,email,job_title
Ali Tan,+60123456789,ali@example.com,Business Owner
```

大小写不限，例如 `Full_Name`, `PHONE_NUMBER`, `Email`, `job_title` 也可以。系统不会读取 `campaign_name`, `created_time`, `form_id` 等其他栏位。Facebook 导出的 UTF-16 / tab-separated CSV 也可以直接导入。

## 目前版本

这个版本的数据存在浏览器 `localStorage`，适合单人本机使用。CSV 里的其他栏位不会被保存。真正自动发送 WhatsApp / Email 需要之后接：

- Meta WhatsApp Cloud API
- Email provider, for example SendGrid, Mailgun, Gmail API, or SMTP
- Database, for example Supabase, Firebase, Airtable, or MySQL
- Scheduler / automation worker

## Vercel + Firestore + Cloudflare R2 视频后台

这个仓库现在也包含一个可部署到 Vercel 的安全视频后台：

- `/admin`：管理员登录、上传视频、首帧预览、编辑视频名称、复制观看链接、查看观看记录。
- `/watch/:id`：观众输入姓名、电话和观看密码后观看视频。
- `api/`：Vercel Serverless Functions，负责管理员验证、视频资料、观看记录、短期签名上传和播放链接。
- `public/`：云端后台和观看页。
- Firestore：保存视频资料、观看密码、期限和观看记录。
- Cloudflare R2：保存实际视频文件，并通过短期签名链接上传与播放。

部署需要在 Vercel 设置环境变量，参考 `.env.vercel.example`。R2 Bucket 必须允许 `https://champion-course-video-room.vercel.app` 使用 `PUT`、`GET` 和 `HEAD`，并允许 `Content-Type` 请求头。后台 API 不允许通过环境变量切换成公开访问；仍须设置强管理员密码。视频文件通过 Vercel API 产生的短期 signed URL 由浏览器直传 Cloudflare R2，避免触碰 Vercel Function request body 限制；Vercel API 只负责验证、签名和记录。

