/** Tiny DOM helpers. Everything is set through `textContent`, never `innerHTML`: a
 *  recipe is a file anyone may hand you, and its title ends up on this page. */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v
    else node.setAttribute(k, v)
  }
  for (const child of children) {
    node.append(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return node
}

export const text = (tag: keyof HTMLElementTagNameMap, s: string, cls?: string) =>
  el(tag, cls ? { class: cls } : {}, [s])

export function clear(node: Element): void {
  while (node.firstChild) node.firstChild.remove()
}

let fieldSeq = 0

/** A labelled control. The label is wired to the input with `for`/`id` so the field can be
 *  found by its name — by a screen reader, and by the browser test. */
export function field(label: string, input: HTMLElement, hint?: string): HTMLElement {
  const id = input.id || `f${++fieldSeq}`
  input.id = id
  const wrap = el('div', {}, [el('label', { for: id }, [label]), input])
  if (hint) wrap.append(text('p', hint, 'hint'))
  return wrap
}

export function input(attrs: Record<string, string> = {}): HTMLInputElement {
  return el('input', { autocomplete: 'off', spellcheck: 'false', ...attrs })
}

export function button(
  label: string,
  onClick: () => void | Promise<void>,
  cls = 'btn',
): HTMLButtonElement {
  const b = el('button', { class: cls, type: 'button' }, [label])
  b.addEventListener('click', () => {
    const was = b.textContent ?? label
    b.disabled = true
    void Promise.resolve(onClick()).finally(() => {
      b.disabled = false
      b.textContent = was
    })
  })
  return b
}

/** A line of monospace with a copy button, for hashes, addresses and setup codes. */
export function copyable(value: string): HTMLElement {
  const box = el('div', { class: 'code' }, [value])
  // Built by hand rather than with `button`, which restores its own label when the click
  // handler settles and would wipe the "Copied" confirmation a moment after showing it.
  const copy = el('button', { class: 'btn small', type: 'button' }, ['Copy'])
  copy.addEventListener('click', () => {
    void navigator.clipboard
      .writeText(value)
      .then(() => (copy.textContent = 'Copied'))
      // Clipboard access can be refused; selecting the text by hand still works.
      .catch(() => (copy.textContent = 'Select it and copy'))
  })
  return el('div', {}, [box, el('div', { class: 'row' }, [copy])])
}

/** A checkbox with its label on the same line, for yes/no choices inside a card. */
export function checkbox(label: string, checked: boolean, onChange: (on: boolean) => void): HTMLElement {
  const box = input({ type: 'checkbox' })
  box.checked = checked
  box.addEventListener('change', () => onChange(box.checked))
  const wrap = el('label', { class: 'inline' }, [box, label])
  wrap.htmlFor = box.id = `c${++fieldSeq}`
  return wrap
}

export function status(message: string, kind: 'ok' | 'err' | 'note' = 'note'): HTMLElement {
  return text('p', message, kind)
}
