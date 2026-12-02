import type { Page } from 'playwright';
import type { PickedElement } from './types.js';

export async function highlightElementAt(page: Page, x: number, y: number): Promise<void> {
  try {
    await page.evaluate(
      ({ px, py }) => {
        const OVERLAY_ID = '__ag_ide_browser_picker_overlay';
        const target = document.elementFromPoint(px, py);
        let overlay = document.getElementById(OVERLAY_ID);
        if (!target || target === document.documentElement) {
          if (overlay) overlay.style.display = 'none';
          return;
        }
        const rect = target.getBoundingClientRect();
        if (!overlay) {
          overlay = document.createElement('div');
          overlay.id = OVERLAY_ID;
          overlay.style.position = 'fixed';
          overlay.style.pointerEvents = 'none';
          overlay.style.zIndex = '2147483647';
          overlay.style.border = '2px solid #3b82f6';
          overlay.style.background = 'rgba(59, 130, 246, 0.16)';
          overlay.style.borderRadius = '3px';
          overlay.style.boxSizing = 'border-box';
          overlay.style.transition = 'all 40ms ease-out';

          const badge = document.createElement('div');
          badge.id = `${OVERLAY_ID}_badge`;
          badge.style.position = 'absolute';
          badge.style.top = '-20px';
          badge.style.left = '-2px';
          badge.style.background = '#2563eb';
          badge.style.color = '#ffffff';
          badge.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
          badge.style.fontSize = '11px';
          badge.style.lineHeight = '16px';
          badge.style.padding = '1px 6px';
          badge.style.borderRadius = '3px';
          badge.style.whiteSpace = 'nowrap';
          overlay.appendChild(badge);

          document.documentElement.appendChild(overlay);
        }
        overlay.style.display = 'block';
        overlay.style.left = `${rect.left}px`;
        overlay.style.top = `${rect.top}px`;
        overlay.style.width = `${rect.width}px`;
        overlay.style.height = `${rect.height}px`;

        const badge = document.getElementById(`${OVERLAY_ID}_badge`);
        if (badge) {
          const tag = target.tagName.toLowerCase();
          const idPart = target.id ? `#${target.id}` : '';
          badge.textContent = `${tag}${idPart} (${Math.round(rect.width)}×${Math.round(rect.height)})`;
          badge.style.top = rect.top < 22 ? `${rect.height + 2}px` : '-20px';
        }
      },
      { px: x, py: y },
    );
  } catch {
    // ignore transient evaluation errors during navigation
  }
}

export async function clearPickerOverlay(page: Page): Promise<void> {
  try {
    await page.evaluate(() => {
      document.getElementById('__ag_ide_browser_picker_overlay')?.remove();
    });
  } catch {
    // ignore
  }
}

export async function pickElementAt(page: Page, tabId: string, x: number, y: number): Promise<PickedElement | null> {
  await clearPickerOverlay(page);

  const info = await page.evaluate(
    ({ px, py }) => {
      const el = document.elementFromPoint(px, py);
      if (!el) return null;

      function buildCssSelector(node: Element): string {
        if (node.id) {
          return `#${CSS.escape(node.id)}`;
        }
        const parts: string[] = [];
        let curr: Element | null = node;
        let guard = 0;
        while (curr && curr.nodeType === Node.ELEMENT_NODE && curr !== document.documentElement && guard < 6) {
          let part = curr.tagName.toLowerCase();
          if (curr.id) {
            parts.unshift(`#${CSS.escape(curr.id)}`);
            break;
          }
          const testId = curr.getAttribute('data-testid');
          if (testId) {
            parts.unshift(`${part}[data-testid="${CSS.escape(testId)}"]`);
            break;
          }
          const classes = Array.from(curr.classList)
            .filter((c) => !c.includes(':') && c.length < 40)
            .slice(0, 2);
          if (classes.length > 0) {
            part += classes.map((c) => `.${CSS.escape(c)}`).join('');
          }
          const parent: Element | null = curr.parentElement;
          if (parent) {
            const siblings = Array.from(parent.children).filter((s) => s.tagName === curr!.tagName);
            if (siblings.length > 1) {
              const index = siblings.indexOf(curr) + 1;
              part += `:nth-of-type(${index})`;
            }
          }
          parts.unshift(part);
          curr = parent;
          guard += 1;
        }
        return parts.join(' > ');
      }

      const rect = el.getBoundingClientRect();
      const attributes: Record<string, string> = {};
      for (const attr of Array.from(el.attributes)) {
        attributes[attr.name] = attr.value.slice(0, 200);
      }

      const outerHTML = el.outerHTML.length > 1200 ? `${el.outerHTML.slice(0, 1200)}…` : el.outerHTML;
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400);

      return {
        tagName: el.tagName.toLowerCase(),
        id: el.id || undefined,
        className: typeof el.className === 'string' && el.className ? el.className : undefined,
        cssSelector: buildCssSelector(el),
        role: el.getAttribute('role') || undefined,
        ariaLabel: el.getAttribute('aria-label') || undefined,
        text,
        attributes,
        rect: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        outerHTML,
        url: window.location.href,
        pageTitle: document.title || '',
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      };
    },
    { px: x, py: y },
  );

  if (!info) return null;

  let screenshotBase64: string | undefined;
  try {
    const pad = 16;
    const clipX = Math.max(0, info.rect.x - pad);
    const clipY = Math.max(0, info.rect.y - pad);
    const maxW = Math.max(1, info.viewportWidth - clipX);
    const maxH = Math.max(1, info.viewportHeight - clipY);
    const clipW = Math.min(maxW, Math.max(24, info.rect.width + pad * 2));
    const clipH = Math.min(maxH, Math.max(24, info.rect.height + pad * 2));

    if (clipW > 0 && clipH > 0) {
      const buf = await page.screenshot({
        type: 'png',
        clip: { x: clipX, y: clipY, width: clipW, height: clipH },
      });
      screenshotBase64 = buf.toString('base64');
    }
  } catch {
    // ignore screenshot clip errors
  }

  return {
    tabId,
    tagName: info.tagName,
    id: info.id,
    className: info.className,
    cssSelector: info.cssSelector,
    role: info.role,
    ariaLabel: info.ariaLabel,
    text: info.text,
    attributes: info.attributes,
    rect: info.rect,
    outerHTML: info.outerHTML,
    url: info.url,
    pageTitle: info.pageTitle,
    screenshotBase64,
    timestamp: Date.now(),
  };
}
