/**
 * Client half of @local/dsh-quote-reference.
 *
 * 给「文件」类右键目标（交付卡片、文件树行、引用芯片、附件）追加两个菜单项：
 *   1. 引用        —— 把该文件作为 `@` 引用芯片插入当前对话的输入框；
 *   2. 引用到新对话 —— 新开一个会话，并把 `@路径 ` 预置进它的草稿。
 *
 * 两条路都走官方能力：芯片交给会话自己的 `input.addFiles`（与拖文件进输入框同一条路），
 * 新会话交给 `uiWorkspace.startSession` 的草稿初始化。插件不自己实现引用序列化，
 * 也不替用户按发送键。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-quote-reference',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 客户端根 context，供菜单回调惰性取服务。 */
    let clientCtx = null

    /**
     * 取可读的错误文案。
     * @param cause - 任意抛出物。
     * @returns 消息文本。
     */
    function messageOf(cause) {
      if (cause === null || cause === undefined) return '未知错误'
      return cause instanceof Error ? cause.message : String(cause)
    }

    /**
     * 反斜杠统一成正斜杠，便于按工作区根做前缀比较。
     * @param value - 原始路径。
     * @returns 正斜杠路径。
     */
    function toPosix(value) {
      return String(value).replace(/\\/g, '/')
    }

    /**
     * 绝对路径 → 工作区相对路径。
     *
     * 官方 `@` 候选给的是「相对工作区根 + 正斜杠」，模型也按这个解析，所以必须同样处理。
     * 不在工作区里就原样返回，与官方拖拽文件的行为一致。
     * @param absolute - 目标路径。
     * @param cwd - 会话工作区根。
     * @returns 相对路径。
     */
    function workspaceRelative(absolute, cwd) {
      const text = toPosix(absolute)
      const root = typeof cwd === 'string' ? toPosix(cwd).replace(/\/+$/, '') : ''
      if (root === '') return text
      if (text === root) return ''
      return text.startsWith(`${root}/`) ? text.slice(root.length + 1) : text
    }

    /**
     * 取路径最后一段。
     * @param value - 路径。
     * @returns 文件名。
     */
    function basenameOf(value) {
      const text = toPosix(value).replace(/\/+$/, '')
      const at = text.lastIndexOf('/')
      return at === -1 ? text : text.slice(at + 1)
    }

    /**
     * 相对路径 → `@` 引用文本；含空格用引号包起来，含控制字符则拒绝。
     * @param path - 相对路径。
     * @returns 引用文本；不可引用时 undefined。
     */
    function formatMention(path) {
      if (/[\u0000-\u001f\u007f-\u009f"]/u.test(path)) return undefined
      return /\s/u.test(path) ? `@"${path}"` : `@${path}`
    }

    /**
     * 把目标文件解析成引用所需的三个值。
     * @param sessionId - 目标文件所属会话。
     * @param path - 目标文件路径（绝对或工作区相对）。
     * @returns `{ relative, mention, name }`。
     */
    function resolveTarget(sessionId, path) {
      const sessions = clientCtx === null ? undefined : clientCtx.get('sessions')
      const cwd = sessions === undefined || sessions === null
        ? undefined
        : sessions.list.getSnapshot().byId[sessionId]?.cwd
      const relative = workspaceRelative(path, cwd)
      if (relative === '') throw new Error('工作区根目录本身无法引用')
      const mention = formatMention(relative)
      if (mention === undefined) throw new Error(`路径含无法引用的字符：${basenameOf(relative)}`)
      return { relative, mention, name: basenameOf(relative) }
    }

    /**
     * 把若干文件作为 `@` 引用芯片插入指定会话的输入框。
     *
     * 不自己实现芯片：交给官方 `addFiles`，序列化、点击预览、草稿持久化、
     * 发送时展开成模型文本全部沿用官方行为。只插入、不发送。
     * @param sessionId - 目标会话。
     * @param path - 目标文件路径。
     * @returns 成功提示文本。
     */
    function quoteIntoCurrent(sessionId, path) {
      const conversation = clientCtx.get('conversation')
      const sessions = clientCtx.get('sessions')
      if (conversation === undefined || conversation === null) throw new Error('对话服务不可用')
      if (sessions === undefined || sessions === null) throw new Error('会话服务不可用')
      const actx = sessions.scope(sessionId)
      if (actx === undefined || actx === null) throw new Error('目标对话尚未就绪')
      const input = conversation.input.for(actx)
      if (input === null || input === undefined || typeof input.addFiles !== 'function') {
        throw new Error('该对话的输入框不支持插入引用')
      }
      const target = resolveTarget(sessionId, path)
      const applied = input.addFiles(
        [
          {
            source: 'reference',
            ref: target.mention,
            label: target.name,
            appearance: 'file',
            clipboardText: target.mention
          }
        ],
        []
      )
      if (applied !== true) throw new Error('输入框正忙（正在提交），稍后再试')
      try {
        input.focus()
      } catch (ignored) {
        // 焦点是锦上添花，拿不到不算失败
      }
      return `已引用 ${target.name} 到当前对话`
    }

    /**
     * 新开一个会话，并把该文件的 `@` 引用预置进它的草稿。
     *
     * `startSession` 不返回新会话 id，所以引用只能作为草稿文本预置；
     * 官方 `@` 引用在发送时同样展开成 `@路径` 文本，语义一致。
     * @param sessionId - 目标文件所属会话（用来解析相对路径）。
     * @param path - 目标文件路径。
     * @returns 成功提示文本。
     */
    function quoteIntoNewSession(sessionId, path) {
      const uiWorkspace = clientCtx.get('uiWorkspace')
      if (uiWorkspace === undefined || uiWorkspace === null) throw new Error('工作区服务不可用')
      const target = resolveTarget(sessionId, path)
      uiWorkspace.startSession(undefined, {
        prompt: `${target.mention} `,
        whenDraftExists: 'replace'
      })
      return `已在新对话中预置 ${target.name} 的引用`
    }

    /**
     * 菜单贡献：文件目标的两个「引用」动作。
     *
     * order 150 排在官方 file-actions(200) 之前，用户先看到「引用」再看到下载/保存。
     * @param ctx - 客户端根 context。
     * @returns 注销函数。
     */
    function registerFileMenus(ctx) {
      return ctx.contextMenus.register({
        id: 'quote-reference.file',
        target: 'file',
        order: 150,
        resolve(target) {
          const sessionId = target.sessionId
          const path = target.path
          if (typeof sessionId !== 'string' || typeof path !== 'string' || path === '') return []
          return [
            {
              id: 'quote-reference.current',
              label: '引用',
              icon: { key: 'quote-reference.quote' },
              run: () => {
                try {
                  ctx.contextMenus.notify(quoteIntoCurrent(sessionId, path), true)
                } catch (cause) {
                  ctx.contextMenus.notify(`引用失败：${messageOf(cause)}`, false)
                }
              }
            },
            {
              id: 'quote-reference.new',
              label: '引用到新对话',
              icon: { key: 'quote-reference.quote' },
              run: () => {
                try {
                  ctx.contextMenus.notify(quoteIntoNewSession(sessionId, path), true)
                } catch (cause) {
                  ctx.contextMenus.notify(`引用失败：${messageOf(cause)}`, false)
                }
              }
            }
          ]
        }
      })
    }

    /**
     * 引用项图标（双引号气泡），注册进共享菜单图标表。
     * @returns 图标组件。
     */
    function QuoteIcon() {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: 16,
          height: 16,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true
        },
        h('path', { d: 'M9 7H5.5A2.5 2.5 0 0 0 3 9.5v3A2.5 2.5 0 0 0 5.5 15H8v1.5a1 1 0 0 1-1 1H6' }),
        h('path', { d: 'M20 7h-3.5A2.5 2.5 0 0 0 14 9.5v3A2.5 2.5 0 0 0 16.5 15H19v1.5a1 1 0 0 1-1 1h-1' })
      )
    }

    const inject = ['contextMenus', 'slots']

    /**
     * 插件入口。
     * @param ctx - 客户端根 context。
     */
    function apply(ctx) {
      clientCtx = ctx
      ctx.effect(
        () => ctx.slots.inject('contextMenu.icon', () =>
          ctx.slots.register({ name: 'contextMenu.icon', key: 'quote-reference.quote' }, QuoteIcon)
        ),
        'dsh-quote-reference: menu icon'
      )
      ctx.effect(() => registerFileMenus(ctx), 'dsh-quote-reference: file menu')
      console.log('[dsh-quote-reference] 已激活：文件右键新增「引用」「引用到新对话」')
    }

    return { inject, apply }
  }
})
