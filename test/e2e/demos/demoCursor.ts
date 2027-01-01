/**
 * In-page pieces of the demo recordings: a drawn mouse pointer and an eased
 * scroll helper.
 *
 * Headless Chromium draws no pointer, and Playwright's own action overlay
 * shows one only for the instant of each action, so it pops in, jumps and
 * vanishes. This pointer stays on screen and moves only when the demo kit
 * moves it, step by step, so viewers see one continuous path.
 *
 * Both are plain functions serialised into the page with addInitScript and
 * evaluate, so they must not reference anything outside themselves.
 */

/** Installs `window.__demoCursor` and the scroll-jump monitor. */
export function installDemoCursor(): void {
  const w = window as unknown as Record<string, unknown>;
  if (w.__demoCursor) return;
  const KEY = "__demo_cursor";
  const state = { x: -80, y: -80, shown: false, pressed: false };
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || "{}");
    if (typeof saved.x === "number") state.x = saved.x;
    if (typeof saved.y === "number") state.y = saved.y;
    state.shown = saved.shown === true;
  } catch {
    // Storage can be unavailable on some pages; start hidden.
  }

  let host: HTMLElement | null = null;
  let arrow: HTMLElement | null = null;
  let ring: HTMLElement | null = null;

  const css = `
    :host { all: initial; }
    .pointer {
      position: fixed; left: 0; top: 0; width: 30px; height: 30px;
      transform: translate3d(-100px, -100px, 0);
      will-change: transform;
      transition: opacity 160ms ease;
      filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.35));
    }
    .pointer svg {
      display: block; width: 30px; height: 30px;
      transform-origin: 4px 3px;
      transition: transform 90ms ease-out;
    }
    .pointer.down svg { transform: scale(0.88); }
    .ring {
      position: fixed; width: 36px; height: 36px; margin: -18px 0 0 -18px;
      border-radius: 50%; opacity: 0;
      background: rgba(37, 99, 235, 0.22);
      border: 2px solid rgba(37, 99, 235, 0.5);
    }
    .ring.go { animation: ripple 420ms ease-out forwards; }
    @keyframes ripple {
      from { opacity: 0.9; transform: scale(0.35); }
      to { opacity: 0; transform: scale(1.15); }
    }
  `;
  const svg = `
    <svg viewBox="0 0 30 30" aria-hidden="true">
      <path d="M4 3 L4 24 L9.6 18.7 L13.3 27 L17 25.4 L13.4 17.2 L21 17.2 Z"
        fill="#111" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"/>
    </svg>`;

  const ensure = () => {
    if (host?.isConnected) return true;
    const parent = document.body || document.documentElement;
    if (!parent) return false;
    host = document.createElement("demo-pointer");
    host.style.cssText =
      "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${css}</style><div class="ring"></div><div class="pointer">${svg}</div>`;
    ring = root.querySelector(".ring");
    arrow = root.querySelector(".pointer");
    parent.appendChild(host);
    return true;
  };
  const render = () => {
    if (!arrow) return;
    // The arrow's tip sits at (4, 3) in its own box.
    arrow.style.transform = `translate3d(${state.x - 4}px, ${state.y - 3}px, 0)`;
    arrow.style.opacity = state.shown ? "1" : "0";
    arrow.classList.toggle("down", state.pressed);
  };
  const save = () => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ x: state.x, y: state.y, shown: state.shown }));
    } catch {
      // Not fatal: the next move repaints the pointer anyway.
    }
  };

  w.__demoCursor = {
    move(x: number, y: number) {
      state.x = x;
      state.y = y;
      state.shown = true;
      if (ensure()) render();
      save();
    },
    down() {
      state.pressed = true;
      if (!ensure()) return;
      render();
      if (ring) {
        ring.style.left = `${state.x}px`;
        ring.style.top = `${state.y}px`;
        ring.classList.remove("go");
        void ring.offsetWidth;
        ring.classList.add("go");
      }
    },
    up() {
      state.pressed = false;
      render();
    },
    /**
     * Animates the pointer along a cubic curve with a minimum-jerk speed
     * profile, one step per display frame, and resolves when it arrives.
     */
    glide(args: {
      from: { x: number; y: number };
      c1: { x: number; y: number };
      c2: { x: number; y: number };
      to: { x: number; y: number };
      duration: number;
    }) {
      state.shown = true;
      ensure();
      const { from, c1, c2, to, duration } = args;
      return new Promise<void>((resolve) => {
        const start = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          const e = t * t * t * (10 - 15 * t + 6 * t * t);
          const u = 1 - e;
          state.x = u * u * u * from.x + 3 * u * u * e * c1.x + 3 * u * e * e * c2.x + e * e * e * to.x;
          state.y = u * u * u * from.y + 3 * u * u * e * c1.y + 3 * u * e * e * c2.y + e * e * e * to.y;
          render();
          if (t < 1) requestAnimationFrame(step);
          else {
            save();
            resolve();
          }
        };
        requestAnimationFrame(step);
      });
    },
    hide() {
      state.shown = false;
      render();
      save();
    },
    show() {
      state.shown = true;
      if (ensure()) render();
      save();
    },
  };

  // After a full page load, put the pointer back where it was. Waiting for
  // the load event keeps it out of the DOM while React hydrates.
  const restore = () => {
    if (state.shown && ensure()) render();
  };
  if (document.readyState === "complete") setTimeout(restore, 300);
  else addEventListener("load", () => setTimeout(restore, 300), { once: true });

  // Count frames on the collaboration (MQTT) socket so a script can wait for
  // the editor's history sync to finish before typing anywhere.
  const NativeWebSocket = window.WebSocket;
  if (!(NativeWebSocket as unknown as { __demoTracked?: boolean }).__demoTracked) {
    class TrackedWebSocket extends NativeWebSocket {
      static __demoTracked = true;
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes("/mqtt")) {
          w.__mqttSockets = ((w.__mqttSockets as number) || 0) + 1;
          this.addEventListener("message", () => {
            w.__mqttFrames = ((w.__mqttFrames as number) || 0) + 1;
          });
        }
      }
    }
    window.WebSocket = TrackedWebSocket;
  }

  // While a field is being typed into, keep focus there. The collaborative
  // editor takes focus once when its history syncs; if that lands mid-word
  // the rest of the text would go into the lesson instead of the field.
  document.addEventListener(
    "focusin",
    (event) => {
      const guard = w.__demoTypingIn as HTMLInputElement | HTMLTextAreaElement | null | undefined;
      const target = event.target as HTMLElement | null;
      if (!guard || !guard.isConnected || target === guard || !target?.isContentEditable) return;
      console.log("[demo-jump] focus moved to the editor while typing in a field; restored");
      guard.focus({ preventScroll: true });
      try {
        const end = guard.value.length;
        guard.setSelectionRange(end, end);
      } catch {
        // Some input types do not support selection ranges.
      }
    },
    true,
  );

  // Report any scroll that jumps further in one go than an eased scroll
  // would, so a review can find jarring moves the script did not make.
  const lastTop = new WeakMap<Element, number>();
  document.addEventListener(
    "scroll",
    (event) => {
      const node = (event.target === document ? document.scrollingElement : event.target) as Element | null;
      if (!node || typeof (node as HTMLElement).scrollTop !== "number") return;
      const top = (node as HTMLElement).scrollTop;
      const previous = lastTop.get(node);
      lastTop.set(node, top);
      if (previous === undefined || w.__demoScrolling) return;
      if (Math.abs(top - previous) > 240) {
        console.log(`[demo-jump] ${Math.round(top - previous)}px scroll on ${node.tagName.toLowerCase()}`);
      }
    },
    true,
  );
}

export interface ScrollOptions {
  block: "center" | "start";
  onlyIfNeeded?: boolean;
  marginTop: number;
  marginBottom: number;
  pace: number;
}

/**
 * Scrolls every container between the element and the page so the element
 * sits comfortably in view, with an eased animation instead of a jump.
 * Resolves when the movement has finished.
 */
export async function easeIntoView(element: Element, options: ScrollOptions): Promise<boolean> {
  const w = window as unknown as Record<string, unknown>;
  const scrollable = (node: Element) => {
    const style = getComputedStyle(node);
    return /(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
  };
  const containers: Element[] = [];
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node === document.body || node === document.documentElement) break;
    if (scrollable(node)) containers.push(node);
  }
  containers.push(document.scrollingElement || document.documentElement);

  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const animate = (node: Element, to: number) =>
    new Promise<void>((resolve) => {
      const target = node as HTMLElement;
      const from = target.scrollTop;
      const distance = to - from;
      if (Math.abs(distance) < 2) return resolve();
      const duration = Math.min(1400, Math.max(450, 380 + Math.abs(distance) * 0.45)) * options.pace;
      const previousBehavior = target.style.scrollBehavior;
      target.style.scrollBehavior = "auto";
      const start = performance.now();
      w.__demoScrolling = true;
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        target.scrollTop = from + distance * ease(t);
        if (t < 1) requestAnimationFrame(step);
        else {
          target.style.scrollBehavior = previousBehavior;
          w.__demoScrolling = false;
          resolve();
        }
      };
      requestAnimationFrame(step);
    });

  let moved = false;
  for (const node of containers) {
    const rect = element.getBoundingClientRect();
    const isPage = node === document.scrollingElement || node === document.documentElement;
    const bounds = isPage ? { top: 0, bottom: innerHeight } : node.getBoundingClientRect();
    const top = Math.max(bounds.top, options.marginTop);
    const bottom = Math.min(bounds.bottom, innerHeight - options.marginBottom);
    if (options.onlyIfNeeded && rect.top >= top && rect.bottom <= bottom) continue;
    const height = bottom - top;
    if (height <= 0) continue;
    const delta =
      options.block === "start" || rect.height > height * 0.9
        ? rect.top - top - 24
        : rect.top + rect.height / 2 - (top + height / 2);
    const target = node as HTMLElement;
    const max = target.scrollHeight - target.clientHeight;
    const to = Math.max(0, Math.min(max, target.scrollTop + delta));
    if (Math.abs(to - target.scrollTop) < 2) continue;
    await animate(node, to);
    moved = true;
  }
  return moved;
}

/** Eased scroll of whatever scrolls under a viewport point. */
export async function easeScrollBy(
  args: { deltaY: number; x: number; y: number; pace: number },
): Promise<number> {
  const w = window as unknown as Record<string, unknown>;
  const scrollable = (node: Element) => {
    const style = getComputedStyle(node);
    return /(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
  };
  let node: Element | null = document.elementFromPoint(args.x, args.y);
  while (node && node !== document.body && node !== document.documentElement && !scrollable(node)) {
    node = node.parentElement;
  }
  const target = (node && node !== document.body && node !== document.documentElement
    ? node
    : document.scrollingElement || document.documentElement) as HTMLElement;
  const from = target.scrollTop;
  const max = target.scrollHeight - target.clientHeight;
  const to = Math.max(0, Math.min(max, from + args.deltaY));
  const distance = to - from;
  if (Math.abs(distance) < 2) return 0;
  const duration = Math.min(1500, Math.max(600, 450 + Math.abs(distance) * 0.5)) * args.pace;
  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const previousBehavior = target.style.scrollBehavior;
  target.style.scrollBehavior = "auto";
  w.__demoScrolling = true;
  await new Promise<void>((resolve) => {
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      target.scrollTop = from + distance * ease(t);
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
  target.style.scrollBehavior = previousBehavior;
  w.__demoScrolling = false;
  return distance;
}

/** Eased scroll of one specific element by some pixels. */
export async function easeElementScroll(
  element: Element,
  args: { deltaY: number; pace: number },
): Promise<number> {
  const w = window as unknown as Record<string, unknown>;
  const target = element as HTMLElement;
  const from = target.scrollTop;
  const max = target.scrollHeight - target.clientHeight;
  const to = Math.max(0, Math.min(max, from + args.deltaY));
  const distance = to - from;
  if (Math.abs(distance) < 2) return 0;
  const duration = Math.min(1500, Math.max(600, 450 + Math.abs(distance) * 0.5)) * args.pace;
  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const previousBehavior = target.style.scrollBehavior;
  target.style.scrollBehavior = "auto";
  w.__demoScrolling = true;
  await new Promise<void>((resolve) => {
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      target.scrollTop = from + distance * ease(t);
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
  target.style.scrollBehavior = previousBehavior;
  w.__demoScrolling = false;
  return distance;
}
