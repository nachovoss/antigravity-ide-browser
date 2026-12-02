import type { Page } from 'playwright';

export interface SnapshotResult {
  url: string;
  title: string;
  refCount: number;
  tree: string;
  truncated: boolean;
}

export async function takePageSnapshot(page: Page, maxLength = 25000): Promise<SnapshotResult> {
  const raw = await page.evaluate(() => {
    const win = window as unknown as {
      __agBrowserRefs?: Map<string, Element>;
    };
    const refs = new Map<string, Element>();
    win.__agBrowserRefs = refs;

    let counter = 0;
    const lines: string[] = [];

    const interactiveTags = new Set([
      'a',
      'button',
      'input',
      'select',
      'textarea',
      'option',
      'summary',
      'details',
    ]);
    const interactiveRoles = new Set([
      'button',
      'link',
      'textbox',
      'searchbox',
      'combobox',
      'listbox',
      'option',
      'checkbox',
      'radio',
      'switch',
      'tab',
      'menuitem',
      'slider',
      'spinbutton',
    ]);
    const landmarkTags = new Set(['header', 'nav', 'main', 'aside', 'footer', 'section', 'form', 'dialog']);
    const headingTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

    function isVisible(el: Element): boolean {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    function getRole(el: Element): string {
      const explicit = el.getAttribute('role');
      if (explicit) return explicit.toLowerCase();
      const tag = el.tagName.toLowerCase();
      if (tag === 'a' && el.hasAttribute('href')) return 'link';
      if (tag === 'button') return 'button';
      if (tag === 'select') return 'combobox';
      if (tag === 'textarea') return 'textbox';
      if (tag === 'input') {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
        if (type === 'range') return 'slider';
        if (type === 'search') return 'searchbox';
        return 'textbox';
      }
      if (headingTags.has(tag)) return `heading[${tag}]`;
      if (landmarkTags.has(tag)) return tag;
      return tag;
    }

    function isInteractive(el: Element, role: string): boolean {
      const tag = el.tagName.toLowerCase();
      if (interactiveTags.has(tag) || interactiveRoles.has(role)) return true;
      if (el.hasAttribute('onclick') || el.hasAttribute('contenteditable')) return true;
      const tabIndex = el.getAttribute('tabindex');
      if (tabIndex !== null && tabIndex !== '-1') return true;
      return false;
    }

    function cleanText(value: string | null | undefined, max = 100): string {
      if (!value) return '';
      const compact = value.replace(/\s+/g, ' ').trim();
      if (compact.length <= max) return compact;
      return `${compact.slice(0, max - 1)}…`;
    }

    function getAccessibleLabel(el: Element): string {
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) return cleanText(ariaLabel);
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const labelText = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent || '')
          .join(' ');
        if (labelText.trim()) return cleanText(labelText);
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        if (el.id) {
          const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (forLabel?.textContent) return cleanText(forLabel.textContent);
        }
        const parentLabel = el.closest('label');
        if (parentLabel?.textContent) return cleanText(parentLabel.textContent);
        if ('placeholder' in el && el.placeholder) return cleanText(el.placeholder);
      }
      const title = el.getAttribute('title');
      if (title) return cleanText(title);
      const alt = el.getAttribute('alt');
      if (alt) return cleanText(alt);
      return cleanText(el.textContent);
    }

    function directText(el: Element): string {
      let out = '';
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          out += ` ${child.textContent || ''}`;
        }
      }
      return cleanText(out, 140);
    }

    function walk(el: Element, depth: number): void {
      if (el.id === '__ag_ide_browser_picker_overlay') return;
      if (!isVisible(el)) return;

      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg') return;

      const role = getRole(el);
      const interactive = isInteractive(el, role);
      const heading = headingTags.has(tag);
      const landmark = landmarkTags.has(tag);
      const indent = '  '.repeat(Math.min(depth, 8));

      let emitted = false;

      if (interactive) {
        counter += 1;
        const ref = `e${counter}`;
        refs.set(ref, el);

        const label = getAccessibleLabel(el);
        const parts: string[] = [`${indent}[${ref}] ${role}`];
        if (label) parts.push(`"${label}"`);

        if (el instanceof HTMLInputElement) {
          if (el.type === 'checkbox' || el.type === 'radio') {
            parts.push(el.checked ? '(checked)' : '(unchecked)');
          } else if (el.type === 'password') {
            parts.push(el.value ? '(value=***)' : '(empty)');
          } else if (el.value) {
            parts.push(`value="${cleanText(el.value, 60)}"`);
          }
          if (el.disabled) parts.push('(disabled)');
        } else if (el instanceof HTMLTextAreaElement) {
          if (el.value) parts.push(`value="${cleanText(el.value, 60)}"`);
          if (el.disabled) parts.push('(disabled)');
        } else if (el instanceof HTMLSelectElement) {
          const selected = el.options[el.selectedIndex]?.text || el.value;
          if (selected) parts.push(`selected="${cleanText(selected, 60)}"`);
        } else if (el instanceof HTMLAnchorElement && el.getAttribute('href')) {
          parts.push(`href="${cleanText(el.getAttribute('href'), 80)}"`);
        } else if (el instanceof HTMLButtonElement && el.disabled) {
          parts.push('(disabled)');
        }

        const expanded = el.getAttribute('aria-expanded');
        if (expanded === 'true' || expanded === 'false') {
          parts.push(`expanded=${expanded}`);
        }

        lines.push(parts.join(' '));
        emitted = true;
      } else if (heading) {
        const text = cleanText(el.textContent, 140);
        if (text) {
          lines.push(`${indent}${role} "${text}"`);
          emitted = true;
        }
      } else if (landmark) {
        const ariaLabel = cleanText(el.getAttribute('aria-label'), 60);
        lines.push(ariaLabel ? `${indent}${role} "${ariaLabel}"` : `${indent}${role}`);
        emitted = true;
      } else {
        const text = directText(el);
        if (text) {
          lines.push(`${indent}text "${text}"`);
          emitted = true;
        }
      }

      const nextDepth = emitted ? depth + 1 : depth;
      for (const child of Array.from(el.children)) {
        walk(child, nextDepth);
      }
    }

    if (document.body) {
      walk(document.body, 0);
    }

    return {
      url: window.location.href,
      title: document.title || '',
      refCount: counter,
      fullTree: lines.join('\n'),
    };
  });

  const truncated = raw.fullTree.length > maxLength;
  const tree = truncated
    ? `${raw.fullTree.slice(0, maxLength)}\n... [truncated, ${raw.fullTree.length - maxLength} chars omitted]`
    : raw.fullTree;

  return {
    url: raw.url,
    title: raw.title,
    refCount: raw.refCount,
    tree,
    truncated,
  };
}

export async function resolveRefCenter(
  page: Page,
  ref: string,
): Promise<{ x: number; y: number; tagName: string } | null> {
  return page.evaluate((targetRef: string) => {
    const win = window as unknown as {
      __agBrowserRefs?: Map<string, Element>;
    };
    const el = win.__agBrowserRefs?.get(targetRef);
    if (!el || !el.isConnected) return null;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      tagName: el.tagName.toLowerCase(),
    };
  }, ref);
}

export async function focusAndClearRef(page: Page, ref: string, clear: boolean): Promise<boolean> {
  return page.evaluate(
    ({ targetRef, shouldClear }) => {
      const win = window as unknown as {
        __agBrowserRefs?: Map<string, Element>;
      };
      const el = win.__agBrowserRefs?.get(targetRef);
      if (!el || !el.isConnected) return false;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      if (el instanceof HTMLElement) {
        el.focus();
      }
      if (shouldClear) {
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.value = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (el instanceof HTMLElement && el.isContentEditable) {
          el.textContent = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      return true;
    },
    { targetRef: ref, shouldClear: clear },
  );
}

export async function selectRefOption(page: Page, ref: string, value: string): Promise<string[] | null> {
  return page.evaluate(
    ({ targetRef, optionValue }) => {
      const win = window as unknown as {
        __agBrowserRefs?: Map<string, Element>;
      };
      const el = win.__agBrowserRefs?.get(targetRef);
      if (!(el instanceof HTMLSelectElement) || !el.isConnected) return null;
      let matched = false;
      for (const opt of Array.from(el.options)) {
        if (opt.value === optionValue || opt.text.trim() === optionValue) {
          opt.selected = true;
          matched = true;
        } else if (!el.multiple) {
          opt.selected = false;
        }
      }
      if (!matched) {
        el.value = optionValue;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return Array.from(el.selectedOptions).map((o) => o.value);
    },
    { targetRef: ref, optionValue: value },
  );
}
