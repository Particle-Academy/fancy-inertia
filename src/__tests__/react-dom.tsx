import { act, createElement, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach } from "vitest";

export { act };

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots = new Map<HTMLElement, Root>();

export function render(element: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.set(container, root);
  act(() => root.render(element));
  return {
    container,
    rerender(next: ReactNode) { act(() => root.render(next)); },
    unmount() {
      if (!roots.delete(container)) return;
      act(() => root.unmount());
      container.remove();
    },
  };
}

export function cleanup() {
  for (const [container, root] of roots) {
    act(() => root.unmount());
    container.remove();
  }
  roots.clear();
}

afterEach(cleanup);

export function renderHook<T>(read: () => T) {
  const result = { current: undefined as T };
  function Probe() {
    const value = read();
    useLayoutEffect(() => { result.current = value; });
    return null;
  }
  const view = render(createElement(Probe));
  return { result, rerender() { view.rerender(createElement(Probe)); }, unmount: view.unmount };
}

export const fireEvent = {
  click(target: EventTarget, init: MouseEventInit = {}) {
    let dispatched = false;
    act(() => { dispatched = target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
    return dispatched;
  },
};

function unique(matches: HTMLElement[], description: string) {
  if (matches.length !== 1) throw new Error(`Expected one ${description}, found ${matches.length}`);
  return matches[0];
}

function nameOf(element: HTMLElement) {
  const labelledBy = element.getAttribute("aria-labelledby");
  const label = labelledBy
    ? labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ")
    : element.getAttribute("aria-label") ?? element.textContent ?? "";
  return label.replace(/\s+/g, " ").trim();
}

function exposed(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden || node.getAttribute("aria-hidden") === "true") return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

// The existing role queries are named buttons; test-id queries are exact and unique.
export const screen = {
  getByRole(role: "button", options: { name?: string | RegExp } = {}) {
    const matches = [...document.body.querySelectorAll<HTMLElement>("button, [role='button']")].filter((element) => {
      if ((element.getAttribute("role") ?? "button") !== role || !exposed(element)) return false;
      const name = nameOf(element);
      if (options.name instanceof RegExp) { options.name.lastIndex = 0; return options.name.test(name); }
      return options.name === undefined || name === options.name;
    });
    return unique(matches, `${role} named ${String(options.name)}`);
  },
  getByTestId(id: string) {
    return unique([...document.body.querySelectorAll<HTMLElement>("[data-testid]")].filter((element) => element.getAttribute("data-testid") === id), `test id ${id}`);
  },
};

export async function waitFor<T>(assertion: () => T | Promise<T>, options: { timeout?: number; interval?: number } = {}): Promise<T> {
  const end = Date.now() + (options.timeout ?? 1000);
  const interval = options.interval ?? 50;
  for (;;) {
    try { return await assertion(); }
    catch (error) {
      if (Date.now() >= end) throw error;
    }
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, Math.min(interval, Math.max(0, end - Date.now())))); });
  }
}
