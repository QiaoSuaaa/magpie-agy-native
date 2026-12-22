// Manual, session-only Antigravity Desktop prototype. No network or persistence.
(() => {
  'use strict'
  const key = 'agyWinNativeFastPrototype'
  globalThis[key]?.remove?.()

  const composer = '[data-testid="agent-input-box"]'
  const trigger = '[data-testid="model-selector-trigger"]'
  const busy = '[data-testid="input-cancel-button"], [data-testid="stop-button"], button[aria-label*="Stop generating" i], button[aria-label*="Stop generation" i], [data-orb-state="running"], [data-orb-state="steer"], [data-orb-state="waiting"]'
  const ids = ['magpie-codex-gpt-6.2-sol-medium', 'magpie-codex-gpt-6.2-sol-medium-fast']
  const labels = ['GPT-6.2 Sol · ChatGPT (Medium)', 'GPT-6.2 Sol · ChatGPT (Medium · Fast)']
  const confirmationMs = 2500
  let button, probeTimer, pending, removed = false

  function slot(option) {
    if (!option || typeof option !== 'object') return -1
    const refs = [option.modelId, option.value, option.id, option.model].filter(x => typeof x === 'string')
    const slotByLabel = labels.indexOf(typeof option.label === 'string' ? option.label.trim() : '')
    const explicit = refs.filter(x => x.startsWith('magpie-'))
    if (explicit.length) {
      const found = ids.indexOf(explicit[0])
      return found >= 0 && explicit.every(x => x === ids[found]) && (slotByLabel < 0 || slotByLabel === found) ? found : -1
    }
    return slotByLabel
  }

  function currentFiber(element) {
    const key = Object.keys(element).find(k => k.startsWith('__reactFiber$'))
    const fiber = key && element[key]
    if (!fiber?.alternate) return fiber
    let root = fiber
    for (let i = 0; root.return && i < 120; i++) root = root.return
    return root.stateNode?.current && root.stateNode.current !== root ? fiber.alternate : fiber
  }

  function readModelPicker(element) {
    let picker, modelContext, selectorContext, conversationId
    let cursor = currentFiber(element)
    for (let i = 0; cursor && i < 120; i++, cursor = cursor.return) {
      const props = cursor.memoizedProps
      if (!props || typeof props !== 'object') continue
      const value = props.value
      if (!picker && Array.isArray(props.modelOptions) && typeof props.setSelectedModel === 'function') picker = props
      if (!selectorContext && Array.isArray(value?.modelOptions) && typeof value.effortIndex?.forEach === 'function') selectorContext = value
      if (!modelContext && typeof value?.setModelConfigByLabelForConversation === 'function') modelContext = value
      if (!conversationId && typeof props.conversationId === 'string') conversationId = props.conversationId
    }
    const selected = picker?.selectedModel ?? selectorContext?.selectedModel ?? (conversationId && modelContext?.getModelConfigForConversation?.(conversationId))
    const index = slot(selected)
    if (index < 0) return null

    const options = [...(picker?.modelOptions ?? []), ...(selectorContext?.modelOptions ?? []), ...(Array.isArray(modelContext?.visibleModelConfigs) ? modelContext.visibleModelConfigs : [])]
    for (const group of selectorContext?.groups ?? []) {
      if (Array.isArray(group?.options)) options.push(...group.options)
    }
    selectorContext?.effortIndex?.forEach(group => {
      if (typeof group?.forEach === 'function') group.forEach(option => options.push(option))
    })
    const matches = options.filter(option => slot(option) === 1 - index && !option.disabled && !option.hidden && !option.isHidden && !option.isDeprecated && !option.deprecated)
    const exactLabels = new Set(matches.map(o => typeof o.label === 'string' ? o.label : ''))
    const target = exactLabels.size === 1 ? matches[0] : null
    const select = modelContext && conversationId && target?.label
      ? () => modelContext.setModelConfigByLabelForConversation(target.label, conversationId, false)
      : picker && target ? () => picker.setSelectedModel(target) : null
    return { index, conversationId, select, disabled: [picker, selectorContext].some(x => x?.disabled || x?.isDisabled || x?.locked) }
  }

  function detach() {
    button?.remove()
    button = undefined
  }

  function refresh(click = false) {
    if (removed) return
    try {
      const candidates = [...document.querySelectorAll(`${composer} ${trigger}`)].filter(node => node.getClientRects().length)
      if (candidates.length !== 1) return detach()
      const anchor = candidates[0]
      const view = anchor.closest(composer)
      const state = readModelPicker(anchor)
      if (!state || !view) return detach()
      const generating = [...view.querySelectorAll(busy)].some(node => node.getClientRects().length)
      const scope = state.conversationId || anchor
      if (pending && (pending.scope !== scope || state.index === pending.target)) pending = undefined
      if (pending && Date.now() >= pending.deadline) pending.failed = true
      if (click && button?.previousElementSibling === anchor && !generating && !state.disabled && state.select && !pending) {
        const attempt = pending = { scope, target: 1 - state.index, deadline: Date.now() + confirmationMs, failed: false }
        const fail = () => {
          if (removed || pending !== attempt) return
          attempt.failed = true
          refresh()
        }
        try { Promise.resolve(state.select()).catch(fail) } catch { fail() }
      }
      if (button?.previousElementSibling !== anchor) {
        detach()
        button = document.createElement('button')
        button.type = 'button'
        button.dataset.testid = 'win-native-fast-prototype'
        button.setAttribute('aria-label', 'Fast: GPT-6.2 Sol Medium')
        Object.assign(button.style, {
          display: 'inline-grid', placeItems: 'center', alignSelf: 'center', width: '25px', height: '25px',
          marginInlineStart: '3px', padding: '0', borderRadius: '6px', border: '0', color: 'inherit', flexShrink: '0',
        })
        const ns = 'http://www.w3.org/2000/svg'
        const icon = document.createElementNS(ns, 'svg')
        for (const [name, value] of Object.entries({ width: '15', height: '15', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' })) icon.setAttribute(name, value)
        const bolt = document.createElementNS(ns, 'path')
        for (const [name, value] of Object.entries({ d: 'M13 2 4 14h7l-1 8 10-12h-7l1-8z', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linejoin': 'round' })) bolt.setAttribute(name, value)
        icon.append(bolt)
        button.append(icon)
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); refresh(true) })
        anchor.after(button)
      }
      const active = state.index === 1
      button.setAttribute('aria-pressed', String(active))
      button.setAttribute('aria-busy', String(Boolean(pending && !pending.failed)))
      button.disabled = generating || state.disabled || !state.select || Boolean(pending)
      button.style.background = active ? 'color-mix(in srgb, currentColor 13%, transparent)' : 'transparent'
      button.style.fill = active ? 'currentColor' : 'none'
      button.style.cursor = button.disabled ? 'not-allowed' : 'pointer'
      button.style.opacity = button.disabled ? '0.55' : '1'
      button.title = pending
        ? pending.failed ? 'Switch not confirmed. Use the model picker; no retry was sent.' : 'Waiting for Antigravity to confirm the switch…'
        : generating ? 'Wait for the current generation to finish' : !state.select
          ? 'Matching model not available; enable GPT Fast and Fast standalone display, then reload'
          : active ? 'Switch to GPT-6.2 Sol Medium (standard)' : 'Switch to GPT-6.2 Sol Medium Fast (priority)'
    } catch {
      detach()
      if (click) console.warn('[Win Native Fast] This picker could not be controlled. Use the model picker.')
    }
  }

  globalThis[key] = {
    remove() {
      removed = true
      clearInterval(probeTimer)
      detach()
      if (globalThis[key] === this) delete globalThis[key]
    },
  }
  probeTimer = setInterval(refresh, 400)
  refresh()
  console.info('[Win Native Fast] Prototype loaded. Select GPT-6.2 Sol Medium. Reload the window or call agyWinNativeFastPrototype.remove() to unload.')
})()
