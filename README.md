# dsh-quote-reference

给 DeepSeek Harness（DSH）Web 界面**已交付文件卡片**的右键菜单增加两项：

- **引用** —— 把该文件以 `@路径` 形式插入**当前对话**的输入框（只插入，不发送）
- **引用到新对话** —— 新开一个会话，草稿里预置该文件的 `@路径`

用途：把上一个会话产出的成果（PPT、视频、脚本、报表）快速引用到新的对话里继续处理，不用手动找路径、手动敲 `@`。

---

## 一、它是什么

这是一个 **DSH 客户端插件（client plugin）**，不是技能（skill）。

| 维度 | 本插件 | 技能（skill） |
|---|---|---|
| 本质 | 可执行代码，向运行时注册能力 | 一份 Markdown 指令，给模型读 |
| 能否改界面 | 能，本插件就是往右键菜单加项 | 不能 |
| 生效方式 | 进程启动时打进页面 bundle | 模型主动调用时读入上下文 |

判断标准：**要新增界面元素或拦截底层事件 → 插件；只是要一套做事流程 → 技能。**

---

## 二、效果

交付文件卡片右键菜单（顺序由 `order: 150` 决定，排在官方 `file-actions` 200 之前）：

1. **引用**
2. **引用到新对话**
3. 在侧边栏打开
4. 在浮窗中打开
5. 在文件夹显示
6. 使用默认应用打开
7. 复制文件路径
8. 下载

---

## 三、安装

### 1. 放到插件目录

```bash
git clone https://github.com/zjl6212/dsh-quote-reference.git
# 或 https://gitee.com/slofzx/dsh-quote-reference.git
```

把目录放到任意稳定位置，例如 `C:\Users\<你>\.dsh-autostart\dsh-quote-reference`。

### 2. 在 profile 里注册

编辑 `<DSH_HOME>\profiles\web\cordis.patch.yml`，在 `insert:` 列表下加：

```yaml
- insert:
    - id: dsh-quote-reference
      name: '@local/dsh-quote-reference'
```

### 3. 让 npm 能解析这个包名

在 `<DSH_HOME>\profiles\web\package.json` 的 `dependencies` 里加 link：

```json
"@local/dsh-quote-reference": "link:C:/Users/<你>/.dsh-autostart/dsh-quote-reference"
```

然后在 `profiles\web\` 下执行 `npm install`（或 `pnpm install`）让软链生效。

### 4. 重启 web 进程（关键）

客户端插件**只在 web 进程启动时**打进页面 bundle。装完必须真重启：

```powershell
# 找到监听 3080 的进程并结束，再重新启动
Get-NetTCPConnection -LocalPort 3080 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

然后按你平时的启动方式拉起 `dsh web`。

> **踩坑提醒**：如果你的启动脚本写成「3080 已在监听就直接 exit 0」，那 `-Force` 必须带上，否则会"看起来重启了、其实没重启"，右键菜单永远不出现。本机就是踩了这个坑。

### 5. 验证

页面加载后浏览器控制台应出现：

```
[dsh-quote-reference] 已激活：文件右键新增「引用」「引用到新对话」
```

没看到就 `Ctrl+Shift+R` 硬刷新；仍没有则确认访问的 token/端口是不是当前进程的（旧标签绑在已死进程上会"能显示但点不动"）。

---

## 四、机制说明

### 菜单注册

```js
ctx.contextMenus.register({
  id: 'quote-reference.file',
  target: 'file',      // 只对文件类目标出现
  order: 150,          // 排在官方 file-actions(200) 之前
  resolve(target) { /* 返回菜单项与图标 */ }
})
```

### 「引用」的实现

```js
const input = clientCtx.get('conversation').input.for(clientCtx.get('sessions').scope(sessionId))
input.addFiles([{
  source: 'reference',
  ref: target.mention,        // @相对路径
  label: target.name,
  appearance: 'file',
  clipboardText: target.mention
}], [])
```

- 走官方 `@` 引用同一套数据结构，发送时由官方逻辑展开成模型文本
- **只插入，不发送**
- `addFiles` 返回非 `true` 说明输入框正忙（正在提交），此时抛「输入框正忙（正在提交），稍后再试」

### 「引用到新对话」的实现

```js
clientCtx.get('uiWorkspace').startSession(undefined, {
  prompt: `${target.mention} `,
  whenDraftExists: 'replace'
})
```

- `startSession` 不返回新会话 id，因此只能把引用作为**草稿文本**预置
- 官方 `@` 引用在发送时同样展开成 `@路径` 文本，语义一致

---

## 五、文件结构

```
dsh-quote-reference/
├── package.json        # dsh.client / dsh.bundle 声明
├── index.js            # Host 侧，纯客户端插件故为空实现
├── client.js           # 全部逻辑：菜单注册 + 两种引用动作
├── cordis.patch.yml    # 自注册补丁
└── README.md
```

`package.json` 关键字段：

```json
{
  "name": "@local/dsh-quote-reference",
  "exports": { ".": "./index.js", "./client": "./client.js" },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "immediately": true, "inject": [] }
  }
}
```

---

## 六、已知限制

| 限制 | 说明 |
|---|---|
| 只对「文件」目标出现 | `target: 'file'`；文本、消息、会话等目标不显示 |
| 新对话只能预置草稿 | DSH `startSession` 不返回新会话 id，无法在创建后继续往里注入 |
| 必须重启 web 进程 | 客户端插件不热更新（除非 `pnpm run dev:web` 同步重建 bundle） |
| 路径按会话工作区解析 | 引用的是相对会话工作区的路径 |

---

## 七、许可

MIT
