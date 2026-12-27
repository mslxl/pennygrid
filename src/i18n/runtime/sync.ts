// English text for strings produced by wealth-native sync/relay/security/risk.
export const exact: Record<string, string> = {
  // Sync status and invite errors
  "等待另一台设备加入": "Waiting for another device to join",
  "等待另一台设备连接": "Waiting for another device to connect",
  "局域网同步没有运行": "LAN sync is not running",
  "同步正在另一个窗口中运行": "Sync is running in another window",
  "邀请码不正确": "Invite code is wrong",
  "输错次数过多，邀请已作废": "Too many wrong codes; the invitation is void",
  "找不到显示这个邀请码的设备；请确认两台设备在同一网络": "Cannot find the device that shows this code; check that both are on the same network",
  "等待配对超时": "Pairing timed out",
  "附件内容与名称不符": "The attachment's content does not match its name",
  "邀请码格式不正确": "Invite code format is invalid",
  "邀请码已过期": "Invite code has expired",
  "只有所有者设备可以配对另一台设备": "Only the owner's device can pair another device",
  "只有所有者可以邀请成员": "Only the owner can invite members",
  "成员角色只能是编辑者或只读": "Member role must be editor or read-only",
  "只有成员设备可以添加自己的另一台设备": "Only a member device can add another of its own devices",
  "先与账本同步一次，才能添加设备": "Sync with the ledger once before adding a device",
  "邀请已生成，等待成员加入": "Invite created; waiting for a member to join",
  "邀请已生成，等待你的另一台设备加入": "Invite created; waiting for your other device to join",
  "邀请已生成，等待另一台设备加入": "Invite created; waiting for another device to join",
  "当前没有可撤销的邀请": "There is no invitation to revoke",
  "邀请已撤销": "Invitation revoked",
  "邀请码属于另一个账本": "Invite code belongs to a different ledger",
  "只有空账本可以加入共享账本": "Only an empty ledger can join a shared ledger",
  "另一台设备": "Another device",
  "成员或设备已撤销": "Member or device revoked",

  // Sync pairing and connection errors
  "配对没有返回账本": "Pairing did not return a ledger",
  "当前没有可用的邀请": "There is no available invitation",
  "邀请校验失败": "Invitation verification failed",
  "邀请码已被另一台设备使用": "Invite code was already used by another device",
  "这台设备尚未加入当前账本": "This device has not joined the current ledger",
  "连接已关闭": "Connection closed",

  // Relay
  "relay 地址为空": "Relay address is empty",
  "relay 地址无效": "Relay address is not valid",
  "公网 relay 必须使用 https://": "A relay on the internet must use https://",
  "relay 已连接": "Connected to the relay",
  "relay 已连接；等待另一台设备上线": "Connected to the relay; waiting for the other device to come online",

  // Security and backup errors
  "PIN 必须是 6 位数字": "PIN must be 6 digits",
  "PIN 派生失败": "PIN derivation failed",
  "本地数据加密失败": "Local data encryption failed",
  "本地数据没有 nonce": "Local data has no nonce",
  "本地数据没有密文": "Local data has no ciphertext",
  "本地数据格式未知": "Unknown local data format",
  "本地数据 nonce 不是 base64": "Local data nonce is not base64",
  "本地数据 nonce 格式错误": "Invalid local data nonce format",
  "本地数据密文不是 base64": "Local data ciphertext is not base64",
  "本地数据解密失败": "Local data decryption failed",
  "PIN 盐不是 base64": "PIN salt is not base64",
  "PIN 不正确": "Incorrect PIN",
  "本地密钥格式错误": "Invalid local key format",
  "本地数据不是 UTF-8": "Local data is not UTF-8",
  "备份口令至少 8 个字符": "Backup passphrase must be at least 8 characters",
  "备份口令派生失败": "Backup passphrase derivation failed",
  "备份口令加密失败": "Backup passphrase encryption failed",
  "备份口令格式未知": "Unknown backup passphrase format",
  "备份口令没有盐": "Backup passphrase has no salt",
  "备份口令没有 nonce": "Backup passphrase has no nonce",
  "备份口令没有密文": "Backup passphrase has no ciphertext",
  "备份口令的盐不是 base64": "Backup passphrase salt is not base64",
  "备份口令的 nonce 不是 base64": "Backup passphrase nonce is not base64",
  "备份口令的 nonce 格式错误": "Invalid backup passphrase nonce format",
  "备份口令的密文不是 base64": "Backup passphrase ciphertext is not base64",
  "备份口令不正确": "Incorrect backup passphrase",
  "备份密钥格式错误": "Invalid backup key format",

  // Risk stress scenario labels
  "基线": "Baseline",
  "退休第 1 年 -30%": "Retirement year 1 -30%",
  "退休第 5 年 -30%": "Retirement year 5 -30%",
  "连续两年 -30%": "Two consecutive years at -30%",
  "退休后十年实际收益 0%": "0% real return for ten years after retirement",
  "不扣费率对照": "No-fee comparison",

  // Risk warnings
  "当前没有可投资的流动性资产，结果只反映未来供款。": "No investable liquid assets; the result reflects future contributions only.",
  "部分资产缺汇率，组合起点可能偏低。": "Some assets lack exchange rates; the starting portfolio may be understated.",
  "部分持仓缺价格，组合起点可能偏低。": "Some holdings lack prices; the starting portfolio may be understated.",
  "未配置退休收入流，退休支出全部由组合承担。": "No retirement income streams are configured; the portfolio covers all retirement spending.",
  "已到或超过退休年龄，投影从当前组合直接开始提取。": "At or past retirement age; withdrawals start directly from the current portfolio.",
  "波动率为 0，Monte Carlo 与基线确定性结果相同。": "Volatility is 0; Monte Carlo matches the baseline deterministic result.",
  "扣除费率后的预期收益不为正，组合可能长期缩水。": "Expected return after fees is not positive; the portfolio may shrink over time.",

  // Web build status
  "网页版暂不支持 relay；请使用桌面或手机端": "Relay is not supported on the web version; use the desktop or mobile app",
  "不可用": "Unavailable",
  "网页版暂不支持局域网直连；请使用桌面或手机端": "LAN direct connection is not supported on the web version; use the desktop or mobile app",
  "网页版暂不支持局域网直连": "LAN direct connection is not supported on the web version",
};

/** [regex source, replacement] pairs for format! strings; $1, $2 match Rust's {}/named captures in order. */
export const patterns: [string, string][] = [
  // Sync status and connection errors
  ["^已直连 (.+)$", "Directly connected to $1"],
  ["^已加入 (.+)$", "Joined $1"],
  ["^同步失败: (.+)$", "Sync failed: $1"],
  ["^端口 (\\d+) 已被其他程序占用$", "Port $1 is in use by another program"],
  ["^端口需在 1024 到 65535 之间$", "The port must be from 1024 to 65535"],
  ["^网页版不能提供本机 API；请使用桌面端$", "The web version cannot serve the local API; use the desktop app"],
  ["^无法监听本机端口 (\\d+): (.+)$", "Cannot listen on port $1: $2"],
  ["^无法监听局域网端口: (.+)$", "Cannot listen on the LAN port: $1"],
  ["^连接失败: (.+)$", "Connection failed: $1"],
  ["^无法连接: (.+)$", "Cannot connect: $1"],
  ["^无法连接 relay (.+?): 超时$", "Cannot connect to relay $1: timed out"],
  ["^无法连接 relay (.+?): 连接已断开$", "Cannot connect to relay $1: disconnected"],
  ["^无法连接 relay (.+?): (.+)$", "Cannot connect to relay $1: $2"],
  ["^无法连接 (.+?): (.+)$", "Cannot connect to $1: $2"],

  // Relay
  ["^已通过 relay 连接 (.+)$", "Connected to $1 through the relay"],
  ["^relay 返回 HTTP (.+)$", "Relay answered HTTP $1"],
];
