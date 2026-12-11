# 认证：账号密码（含验证码）

`@onetwosmall/plugin-auth-basic-enhancement`

在 NocoBase 原生「账号密码」认证之上增加**短信 / 邮箱验证码**，并对**发码次数**做按号码计次的限流；限流阈值可在后台调整，被限制的号码可由管理员一键解禁。

> 仅支持 **V2（现代界面）**。V1/旧界面不注册任何配置入口。

- 当前版本：`0.2.4`
- 依赖：`@nocobase/plugin-auth`、`@nocobase/plugin-verification`、`@nocobase/client-v2`
- 协议：Apache-2.0

## 功能

- **双步登录**：账号 + 密码校验通过后，服务端返回一次性 ticket 与脱敏后的接收目标，再校验验证码才签发 token；ticket 有效期 5 分钟。
- **注册校验**：可开关「注册时校验」「登录时校验」，同一时刻只启用一种通道（短信 / 邮箱 / 不启用）。
- **按号码计次**：只按接收方（手机号 / 邮箱）+ 场景计数，**不看来源 IP**，办公网络共用出口不会把所有人一起拦掉。
- **可配置阈值**：发送次数与统计窗口在后台直接改，改完立即生效。
- **管理员解禁**：受限号码进「受限名单」，可单个或批量解禁；窗口到期也会自动解禁。
- **可读的失败提示**：区分「次数用尽」「发码过于频繁」「通道繁忙」「通道不可用」，不泄露账号是否存在、手机号与服务商原始错误（原始错误只进服务端日志）。
- **密码失败限次**：默认沿用系统「密码策略」的阈值与「已锁定用户」表；未启用该插件时自动降级为本插件自管，并在「受限名单」里解禁。

## 安装与升级

1. 上传 `plugin-auth-basic-enhancement-<version>.tgz`（插件管理器 → 上传插件），或 `yarn add file:<path>/plugin-auth-basic-enhancement-<version>.tgz`。
2. 启用插件。
3. 同步表结构并重建前端：

   ```bash
   yarn nocobase upgrade      # 只同步表可加 --skip-code-update
   yarn build
   ```

4. 重启应用。

**版本回退提醒**：若目标环境的 `applicationPlugins.version` 仍记录着更大的版本（例如早期的 `2.3.0-beta.24`），安装 `0.2.1` 属于版本回退，插件管理器可能跳过升级。先卸载（或删除该插件记录）再安装，或直接改记录后重新升级：

```sql
update "applicationPlugins"
   set version = '0.2.1'
 where name = '@onetwosmall/plugin-auth-basic-enhancement';
```

## 配置位置

| 位置 | 能做什么 |
| --- | --- |
| 设置中心 → **基础登录增强**（左侧置顶） | 「发送限制」改发码次数 / 窗口，以及本地模式的密码错误次数 / 窗口 / 锁定时长；「受限名单」查看与解禁 |
| 设置中心 → 用户认证 → 认证器 → **配置** | 认证器本身的通道、场景、验证器；顶部同样内嵌「发送限制」，保存即生效 |

直达地址：`/admin/settings/auth-basic-enhancement`（现代界面为 `/v/admin/settings/auth-basic-enhancement`）。

## 发送限制的语义

| 项 | 默认值 | 说明 |
| --- | --- | --- |
| 发送次数上限 | `5` | 单个号码在窗口内可取码的次数，上限 `1000` |
| 统计窗口（秒） | `600` | 窗口长度，上限 `86400` |
| `0` | — | 两项必须同时为 `0` 才表示关闭限制；只填一半会被服务端按「关闭」处理，避免「有上限无窗口」把请求永久拦住 |

- 计数键：`send-code:receiver:<scene>:<receiver>:<windowMs>`，按接收方与场景隔离。
- **登录成功不会清零**发送计数：否则同一号码可以「取码 → 登录 → 计数清零 → 再取码」无限循环。计数只在窗口到期或管理员解封时重置。
- 密码错误另按账号计次，规则见下节「密码失败限次」。

## 密码失败限次

密码错误次数**沿用系统「设置 → 安全性 → 密码策略」**；该插件不可用时自动降级，两种模式都由本插件判定与写锁：

| 模式 | 触发条件 | 阈值来源 | 锁定写入 | 解禁入口 |
| --- | --- | --- | --- | --- |
| `system` | 已启用 `@nocobase/plugin-password-policy` | 其「密码登录安全」中的最大错误次数 / 统计间隔 / 锁定时间 | `lockedUsers`（与其共用一张表） | 设置 → 安全性 → **已锁定用户** |
| `local` | 未启用或读取失败 | 本插件设置，默认 `10 次 / 300 秒 / 锁定 300 秒`，可在「发送限制」页调整 | 本插件 `basicEnhancementThrottleLocks`（`scene = password`） | 本插件「受限名单」 |

- 模式**每次登录实时判定**：运行中启用或停用 `password-policy`，下一次登录即切换，无需重启、无需迁移、不落开关。
- 计数键按**用户**：`sign-in:user:<userId>:<windowMs>`；账号不存在时回退 `sign-in:account:<account>:<windowMs>`，换用户名 / 邮箱写法绕不过去，探测不存在的账号同样受限。
- **登录前预检**：命中锁定直接返回 `423`，不校验密码、不发短信，提示语给出剩余解锁分钟数。
- **第 N 次失败当场锁定**：达到阈值的这一次就返回 `423`，不再多给一次机会。
- **登录成功清零**，两种模式一致。
- 系统模式下「锁定时间 = 0」表示只计数不锁定，此时超限返回 `429`；「最大错误次数 = 0」表示不限次。
- 系统模式下**锁定行是唯一闸门**：管理员在「已锁定用户」里删除该行即刻生效，遗留计数不会继续拦住用户。
- `local` 模式的三个数值都可配置：**错误次数上限**（0–100）、**统计窗口**（30–86400 秒）、**锁定时间**（0–86400 秒）。
  - 错误次数 = `0` 表示不限次，此时不计数、不写锁定行；
  - 锁定时间 = `0` 表示只计数并拒绝（`429`），不写锁定行、无需解禁；
  - 窗口小于 30 秒会被抬到 30 秒：窗口太短根本攒不出次数，等于没有限制。
- 改完立即生效（下一次登录读取新值），不需要重启。
- **表结构自愈**：若「密码策略」已启用、但它的 `passwordPolicy` / `lockedUsers` / `userPasswordHistory` 表缺失（启用后忘了跑 `nocobase upgrade`），本插件会在该插件加载完、它自己读表之前，按**它注册的集合定义**补建三张表并补一条默认策略行；表已存在但**少了列**时，只做**加法**（`addColumn`），不改类型、不删列、不动数据。失败只记日志，判定继续留在 `local` 模式，不影响登录

## 受限名单

达到上限的号码会写入一条记录，状态为：

- `locked`：受限中，窗口到期前不可再取码；
- `released`：管理员已解禁（记录操作人 `releasedBy` 与时间 `releasedAt`）；
- `expired`：窗口到期自动解禁。

列表默认只看「受限中」，可按状态筛选；解禁会重置计数并作废未使用的验证码。

## 错误码

| 错误码 | HTTP | 场景 |
| --- | --- | --- |
| `SEND_CODE_RATE_LIMITED` | 429 | 该号码在本窗口内取码次数已用尽 |
| `SEND_CODE_COOLDOWN` | 429 | 距上次取码太近 |
| `SMS_PROVIDER_RATE_LIMITED` | 429 | 短信服务商限流（通道繁忙） |
| `SMS_PROVIDER_UNAVAILABLE` | 503 | 验证器 / 通道不可用 |
| `SIGN_IN_RATE_LIMITED` | 429 | 同一账号密码错误次数用尽（策略未配置锁定时间时） |
| `USER_LOCKED` | 423 | 账号因密码错误过多被锁定（`system` / `local` 共用，与系统插件同码） |

提示语中英各约 120 条，见 `src/locale/en-US.json`、`src/locale/zh-CN.json`。

## 数据表

- `basicEnhancementSettings`：单行，`options` 存 `{ sendCodeMax, sendCodeWindowSeconds, passwordMaxAttempts, passwordWindowSeconds, passwordLockoutSeconds }`。
- `basicEnhancementThrottleLocks`：`target` / `scene` / `userId` / `counterKey` / `count` / `maxCount` / `windowSeconds` / `lockedAt` / `expiresAt` / `status` / `releasedAt` / `releasedBy` / `releaseReason`。密码锁为 `scene = password`，`counterKey` 记录该行对应的计数键，解禁时据此精确重置。

## 接口

| 接口 | 权限 | 用途 |
| --- | --- | --- |
| `basicEnhancement:sendCode` | public | 发送验证码（受发送限制约束） |
| `basicEnhancementThrottle:getSettings` | root / admin | 读取次数与窗口 |
| `basicEnhancementThrottle:updateSettings` | root / admin | 保存次数与窗口 |
| `basicEnhancementThrottle:listLocks` | root / admin | 受限名单（分页、按状态 / 号码筛选） |
| `basicEnhancementThrottle:releaseLocks` | root / admin | 解禁（按 id 批量） |
| `basicEnhancementThrottle:diagnose` | root / admin | 排查用：当前配置、计数、待用验证码与锁定状态 |

## 目录结构

```
src/
  constants.ts                 常量、错误码、集合名
  server/
    plugin.ts                  注册认证类型、集合、中间件
    basic-enhancement-auth.ts  登录 / 注册的两步校验
    throttle.ts                发码与密码失败的计数规则
    password-policy.ts          系统密码策略适配：模式判定、阈值映射、系统锁定表读写
    throttle-settings.ts       阈值读写与归一化
    throttle-locks.ts          受限记录、到期扫描、解禁
    actions/send-code.ts       发码接口
    actions/throttle-admin.ts  管理接口
    channels/sms.ts            短信通道（服务商错误只写日志）
  client-v2/
    plugin.tsx                 认证类型注册、设置中心入口
    pages/ThrottleSettingsPage.tsx
    components/SendLimitEditor.tsx
    forms/                     登录、注册、认证器配置
```

## 开发

```bash
yarn build packages/plugins/@onetwosmall/plugin-auth-basic-enhancement
yarn tar   packages/plugins/@onetwosmall/plugin-auth-basic-enhancement   # 产出 storage/tar/@onetwosmall/*.tgz
yarn test  packages/plugins/@onetwosmall/plugin-auth-basic-enhancement
```

## 版本记录

- `0.2.4` — 「密码策略」表结构自愈扩展到列：表已存在但缺列时按对方定义补列（纯加法），并修正自愈失败后在同一进程内反复重试的问题。
- `0.2.3` — 「密码策略」表缺失时自愈：启动按对方集合定义补建 `passwordPolicy` / `lockedUsers` / `userPasswordHistory` 并补默认策略行，避免因漏跑 upgrade 而长期停留在本地模式。
- `0.2.2` — 本地模式的密码失败限次改为可配置：错误次数上限、统计窗口、锁定时间均可在「发送限制」页调整（`0` 的语义、上下限与落库归一化）；README 与文案同步。
- `0.2.1` — 密码失败限次接入系统「密码策略」：阈值共用、锁定写入 `lockedUsers`、登录前预检 `423`、按 `userId` 计数；未启用时自动降级为本插件自管并在「受限名单」解禁；发送限制页显示当前模式。
- `0.2.0` — 设置中心入口改用 slug 菜单键（修复设置页无法路由、菜单缺失）；入口置顶；认证器配置抽屉内嵌发送限制；新增中英文案。
- `0.1.0` — 首个内部版本：按号码计次的发送限制、可配置阈值、受限名单与解禁、到期自动解禁、错误码与日志拆分。
