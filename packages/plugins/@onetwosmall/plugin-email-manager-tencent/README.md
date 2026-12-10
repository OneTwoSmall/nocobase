# @onetwosmall/plugin-email-manager-tencent

为 [`@nocobase/plugin-email-manager`](https://www.nocobase.com/) 增加 **腾讯企业邮箱（Tencent Exmail）** 服务商接入能力。

邮件管理的 Gmail / Outlook 接入走 OAuth，而腾讯企业邮箱没有开放的个人邮箱 API，只能通过 IMAP / SMTP 收发。
本插件补齐这条链路，并复用邮件管理插件已有的集合、同步调度、会话归并、发信与前端区块。

## 依赖

- `@nocobase/plugin-email-manager`（必须启用，`mailAccounts` / `mailMessages` 等集合由它提供）
- 运行时依赖：`imapflow`（收信）、`mailparser`（MIME 解析）、`nodemailer`（发信）

## 实现方式

1. `src/server/imap-client.ts`：imapflow 封装，提供 `connect / listMailboxes / searchUids / fetchMessages /
   fetchFlags / addFlags / removeFlags / moveMessages / deleteMessages / downloadMessage`。
2. `src/server/mailbox-roles.ts`：把服务器返回的邮箱目录映射为 `in / out / draft / trash / spam`
   （优先 `SPECIAL-USE`，其次本地化目录名，`INBOX` 始终为收件箱）。
3. `src/server/message-mapping.ts`：把原始 MIME 转为 `mailMessages` 记录（`mailId` 取 RFC 5322 `Message-ID`，
   邮件位置写入 `raw` 与 `rawId`，附件 id 为 `<mailbox>:<uid>:<index>`）。
4. `src/server/sync.ts`：同步算法。首次（或强制）拉取 `startDate` 之后的全量邮件并清除服务端已删除的本地邮件；
   之后按每个目录的 `UIDVALIDITY + lastUid` 游标增量拉取，并刷新最近 200 封邮件的已读状态。
5. `src/server/tencent-exmail.ts`：`AbstractMail` 实现，`messagesSync / messageSend / syncIdentities /
   messageSetReaded / messageTrash / messageDestroy / messageAttachmentGet / messageContentPreview`。
6. `src/server/dispatch.ts`：`MailFactory.create` 的按 `mailAccounts.type` 分发打补丁。邮件管理插件内部用
   硬编码分支判断服务商，没有注册表，因此这里包装静态方法：所有调用点（同步任务、发信、已读、回收站、附件）
   都会自动拿到本插件实现的实例。
7. `src/server/actions/accounts.ts`：`tencentExmail` 资源，提供 `create`（绑定并校验登录）、`testConnection`、
   `list`，只作用于当前登录用户。
8. `src/client-v2/`：绑定表单（`TencentExmailPanel`），两处入口共用同一组件。面板只负责**绑定**，已绑定账号的列表、
   同步与解绑都交给宿主「邮件设置」弹窗里自带的「关联邮箱」表，避免同一份账号列表出现两次。
   - **邮件管理页面 `/admin/mail/manager` →「邮件设置」弹窗**（普通用户主入口）：宿主的设置区块 `MailSettingBlockModel`
     被运行时替换为「宿主渲染 + 本插件的绑定表单」子类；宿主 client 侧只导出插件类、没有服务商注册表，因此只能在
     模型注册表里按名字替换（`src/client-v2/models/injectMailSettingPanel.tsx`）。宿主升级若重命名该模型，注入会
     自动放弃并打印告警，不影响其它功能。
   - **设置中心 →「腾讯企业邮箱」**（管理员排障 / 无邮件管理页面权限的角色），ACL snippet `pm.tencent-exmail`。
   - 另有可摆放区块「腾讯企业邮箱账号」（`TencentMailSettingBlockModel`），用于手工把表单加到任意页面。

## 使用步骤

1. 在腾讯企业邮箱管理后台为账号开启 IMAP/SMTP，并生成**客户端专用密码**。
2. 启用 `@nocobase/plugin-email-manager` 与本插件。
3. 普通用户直接打开邮件管理页面 `/admin/mail/manager` → 顶部「邮件设置」→ 在账号设置下方填写**邮箱地址 + 客户端专用密码**，
   点「绑定」即可；绑定会先真实校验 IMAP 登录，成功后触发一次初始同步。不需要设置中心权限。
4. 管理员也可在 设置中心 → 腾讯企业邮箱（ACL snippet `pm.tencent-exmail`）完成同样的绑定，或把「腾讯企业邮箱账号」
   区块加到任意页面。
5. 绑定成功后，账号会出现在「邮件设置」→「关联邮箱」表中（类型 `tencent-exmail`），该表的操作列提供同步与解绑；
   已同步的邮件在邮件管理的现有区块中查看、回复与发送。


## 在工作流中使用某个用户的邮箱凭据

插件向工作流注册一个节点 **「腾讯企业邮箱凭据」**（类型 `tencentExmailCredential`）：按条件在运行时查出某个用户的
企业邮箱账号，把账号、SMTP 配置和客户端专用密码作为**节点输出**交给下游的「邮件发送」节点。

### 使用步骤

1. 在「邮件发送」节点**之前**添加「腾讯企业邮箱凭据」节点；
2. 按需设置条件（两个条件都支持「常量 / 变量」切换，变量通过变量选择器从上游节点中挑选；留空表示不限制该条件）：
   - **用户 ID**：直接输入 `24`，或从变量选择器里选 `当前用户 / ID` 之类的字段
   - **邮箱地址**：直接输入 `someone@example.com`，或选择 `申请人 / 邮箱` 之类的字段
3. 节点取满足条件、最近更新的一条账号，输出下列变量（在「邮件发送」节点的「节点数据 → 本节点」中选择）：

| 输出 | 用途 |
| --- | --- |
| `password` | 「邮件发送」节点的密码 |
| `email` / `userId` | 发件人地址、记录归属 |
| `smtp.host` / `smtp.port` / `smtp.secure` / `smtp.user` | 服务器、端口、加密模式、用户名 |

### 关于密码的存放

密码作为节点输出，会随节点结果写入 `jobs.result`，因此**执行详情页可以看到**（执行记录默认仅管理员可读）。
如果这不可接受，请改用其它方式给「邮件发送」节点提供密码。

### 行为与限制

- 条件为空且库里有多个账号时，取最近更新的那一条；查不到账号或账号未存密码时节点失败，错误信息里带实际查询条件。
- 变量只支持**固定路径**，因此"按条件动态取"必须由这个节点完成，不能直接写成变量表达式。
- 未启用 `@nocobase/plugin-workflow` 时节点不注册，插件其它功能不受影响。

## 插件参数（可选）
仅在需要覆盖默认服务器地址时使用（例如白标域名），写入应用插件的 `options`：

```json
{
  "servers": {
    "imap": { "host": "imap.exmail.qq.com", "port": 993, "secure": true },
    "smtp": { "host": "smtp.exmail.qq.com", "port": 465, "secure": true }
  }
}
```

## 已知限制

- 客户端专用密码以明文保存在 `mailAccounts.tokens.password`（与邮件管理插件保存 OAuth token 的方式一致）。
  本插件的 `tencentExmail:list/create` 以及 `mailAccounts` 接口响应都会剔除 `tokens`；数据库字段本身仍为明文，
  如需加密存储可结合 `@nocobase/plugin-field-encryption` 加固。
- 腾讯企业邮箱不通过 IMAP 暴露"代发身份"，因此发件身份只有账号本身。
- 默认只同步最近 30 天（`config.startDate` 可调整）；只有成功解析出目录结构时才会执行"清除服务端已删除邮件"，
  目录结构与预期不符时会跳过而不是清空本地数据。
- 已读标记、附件下载、内嵌图片预览各自使用一次短连接（未做连接复用）。同一封邮件的**解析结果**会按
  「账号 + 目录 + UIDVALIDITY + UID」缓存 5 分钟（上限 20 封 / 64MB，LRU 淘汰），因此连续打开同一封邮件里的
  多个附件只下载一次；首次打开仍需整封拉取，20MB 级邮件在慢网络下可能要数秒。缓存参数见
  `src/server/message-cache.ts` 顶部常量。
- 发给自己（或抄送自己）的邮件在服务器上同时存在于收件箱和已发送目录，`Message-ID` 相同，而宿主的
  `mailMessages` 按 `mailId + 邮箱 + 用户` 唯一。本插件保留**收件箱**那一份（用户在这里找收到的邮件），因此这类邮件
  不会重复列在已发送；发给其他人的邮件仍照常归入已发送。
- 腾讯把副本写入「已发送」目录的延迟实测在 4～41 秒之间（与附件大小无关）。所以发送成功后，本插件先按本次发送内容写
  一条发件记录：新建邮件自成一条，回复则挂到被回复邮件的会话根下，发送请求返回时「已发送」就已经更新；副本到达后，
  同步会就地把这条记录补全（`rawId`、服务器侧 `mailId`），不会产生第二条。
  腾讯会改写 `Message-ID`（`<id@domain>` → `<服务器ID+id@domain>`），合并靠 `parseSentCopyMailId` 读取被保留下来的
  原始 id；发给自己（或抄送自己）的邮件仍只保留收件箱那一份，副本到达时会删掉这条本地发件记录。
- 规则/标签、共享邮箱等 Exmail 独有能力尚未接入。

## 测试

### 单元测试（不访问网络）

```bash
TEST_ENV=server-side yarn test packages/plugins/@onetwosmall/plugin-email-manager-tencent
```

IMAP 客户端、SMTP 发信与 `MailFactory` 均可注入替身。客户端测试需要默认的 jsdom 环境，需单独跑：

```bash
yarn test packages/plugins/@onetwosmall/plugin-email-manager-tencent/src/client-v2/__tests__/injectMailSettingPanel.test.tsx
```

### 真机协议测试（真实 IMAP + SMTP 服务）

用本地真实 IMAP 服务（imapkit）与 SMTP 服务（smtp-server）跑插件自己的 IMAP 客户端、MIME 映射、同步算法与发信：

```bash
cd packages/plugins/@onetwosmall/plugin-email-manager-tencent
npm i --no-save imapkit smtp-server imapflow tsx   # 仅测试用，不写入依赖
npx tsx scripts/real-protocol-test.mts
```

覆盖：连接/目录识别、`UIDVALIDITY`、`SEARCH SINCE`、批量 `FETCH`、MIME（中文主题、附件、`In-Reply-To`）、
`STORE` 已读、`MOVE` 回收站、`DELETE`、原始邮件下载、密码错误识别为 `authenticationFailed`、首轮全量同步 +
游标落库 + 本地清理、增量同步只取新 UID、SMTP 发信（收件人/抄送/附件/线程头）。当前 17/17 通过。

### 构建产物装载检查（推荐，验证补丁真的生效）

`MailFactory` 补丁依赖"插件 require 到的宿主模块与邮件管理插件自身的模块是同一份"。这在部署形态下成立，
但 vitest 会把链接进工作区的包放进自己的模块图，与原生 `require` 是两份，因此**单元测试无法证明这一点**。
构建后用纯 Node（与部署一致的单模块图）验证：

```bash
npx nocobase-v1 build packages/plugins/@onetwosmall/plugin-email-manager-tencent
cd packages/plugins/@onetwosmall/plugin-email-manager-tencent
node scripts/dist-wiring-check.mjs
```

脚本会断言：注册后宿主 `MailFactory.create` 被替换、`tencent-exmail` 账号解析为 `TencentExmail` 实例、重复注册幂等。

### 应用级集成（可选，需要真实测试数据库）

`createMockServer` 会真正启动 NocoBase 并加载两个插件，校验插件加载、`tencentExmail` 资源动作注册与
`mailAccounts` 落库。由于它会 `db.clean({ drop: true })`，**必须指向独立库**，绝不能是开发库：

```bash
# env 文件里至少包含 DB_DIALECT=postgres 及连接信息
TEST_ENV=server-side \
TENCENT_APP_INTEGRATION=1 \
APP_ENV_PATH=/path/to/env.postgres \
yarn test packages/plugins/@onetwosmall/plugin-email-manager-tencent/src/server/__tests__/app.integration.test.ts
```

本仓库 dev 环境未安装 sqlite3 驱动，`.env.test` 的 sqlite 配置不可用，需通过 `APP_ENV_PATH` 指向 postgres 配置。

### 运行环境验证（`yarn dev`，推荐用于手工联调）

`createMockServer` 之外，还可以在真实运行的应用里验证。新建一个独立库，避免动到开发库：

```bash
# 建库（示例用 psql，或用任意客户端）
createdb -h 127.0.0.1 -U nocobase nocobase_tencent_dev

# 安装 + 启用两个插件（进程内会启动应用，故用后台执行）
DB_DATABASE=nocobase_tencent_dev APP_PORT=13080 npx nocobase-v1 install
DB_DATABASE=nocobase_tencent_dev APP_PORT=13080 \
  npx nocobase-v1 pm enable @nocobase/plugin-email-manager @onetwosmall/plugin-email-manager-tencent

# 起开发环境
DB_DATABASE=nocobase_tencent_dev APP_PORT=13080 yarn dev
```

`APP_PORT` 是前端端口，服务端在 `APP_PORT + 1`（示例中 13080 / 13081）。启动日志应出现
`Tencent Exmail provider registered into the email manager`；浏览器打开 `http://127.0.0.1:13080/v/admin/mail/manager`，
「邮件设置」里即可看到绑定面板（面板会调用 `tencentExmail:list`）。真实绑定需要腾讯企业邮箱的客户端专用密码。

注意：自定义 action 的入参来自 `ctx.action.params.values`，而框架在非 `/resourcer` 路径下把**整个请求体**塞进
`values`；客户端 `app.apiClient.resource('tencentExmail').create({ values })` 会自动解包成请求体，二者正好匹配，
用裸 HTTP 调试时请直接发送扁平 body（`{ email, password }`）。

## 构建

```bash
npx nocobase-v1 build packages/plugins/@onetwosmall/plugin-email-manager-tencent
```

产物 `dist/` 自带 `node_modules`：`imapflow`、`mailparser`、`nodemailer` 会被打进 `dist/node_modules`（约 12.7 MB），
部署时无需额外安装。`@nocobase/*` 依赖被排除，由宿主提供。

构建会同时产出两个客户端入口：

- `dist/client-v2/index.js`（`src/client-v2`）：真正的功能，邮件设置面板是 v2 的 FlowEngine block。
- `dist/client/index.js`（`src/client`）：v1 的空实现。**必须存在**：宿主的 `pm:listEnabled` 会把所有已启用插件交给 v1 客户端，
  只要缺少这个文件，`/admin/settings/plugin-manager` 就会报
  `Script error for "@onetwosmall/plugin-email-manager-tencent"`（RequireJS 加载 404）。

两个入口的根标记文件 `client.js` / `client-v2.js` 也必须在包内（`package.json` 的 `files` 已包含），构建时靠它们判断
是否编译对应通道。
