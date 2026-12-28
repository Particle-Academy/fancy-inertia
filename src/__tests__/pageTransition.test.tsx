// @vitest-environment jsdom
import { act, startTransition, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FancyPageTransition, type FancyPageTransitionProps } from "../PageTransition";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const render = (ui: ReactElement) => act(() => root.render(ui));
const page = (key: string, text: ReactElement | string = key, props: Partial<FancyPageTransitionProps> = {}) => (
  <FancyPageTransition pageKey={key} transition="blur" {...props}>{text}</FancyPageTransition>
);
const layers = () => [...host.querySelectorAll<HTMLElement>("[data-fancy-pt-layer]")].map((el) => [el.dataset.fancyPtPhase, el.textContent]);
const exitLayer = () => host.querySelector<HTMLElement>('[data-fancy-pt-phase="exit"]');
// jsdom has no AnimationEvent, so React listens for the prefixed name there.
const ANIMATION_END = "AnimationEvent" in window ? "animationend" : "webkitAnimationEnd";
const end = (target: Element) => act(() => { target.dispatchEvent(new Event(ANIMATION_END, { bubbles: true })); });

describe("FancyPageTransition", () => {
  it("holds the outgoing page and drops it when its animation ends", () => {
    render(page("a"));
    expect(layers()).toEqual([["enter", "a"]]);
    render(page("b"));
    expect(layers()).toEqual([["enter", "b"], ["exit", "a"]]);
    end(exitLayer()!);
    expect(layers()).toEqual([["enter", "b"]]);
  });

  it("keeps the outgoing page's DOM and shows what it last rendered", () => {
    render(page("a", <i>one</i>));
    const node = host.querySelector("i");
    render(page("a", <i>two</i>));
    render(page("b"));
    expect(exitLayer()!.querySelector("i")).toBe(node);
    expect(exitLayer()!.textContent).toBe("two");
  });

  // Reduced motion sets `animation: none`, a hidden tab may not animate, and a
  // host stylesheet can override the animation: no animationend ever arrives.
  it("drops the outgoing page when no animationend arrives", () => {
    render(page("a", "a", { duration: 500 }));
    render(page("b", "b", { duration: 500 }));
    act(() => { vi.advanceTimersByTime(499); });
    expect(layers()).toHaveLength(2);
    act(() => { vi.advanceTimersByTime(300); });
    expect(layers()).toEqual([["enter", "b"]]);
  });

  // The animation starts at the first frame, which a slow page delays, and an
  // app may lengthen it in its own CSS.
  it("lets a running animation finish, but not one that never ends", () => {
    render(page("a"));
    render(page("b"));
    const animation = (playState: string, endTime: number) => [{ playState, effect: { getComputedTiming: () => ({ endTime }) } }] as unknown as Animation[];
    let state = animation("running", 900);
    exitLayer()!.getAnimations = () => state;
    act(() => { vi.advanceTimersByTime(800); });
    expect(layers()).toHaveLength(2);
    state = animation("finished", 900);
    act(() => { vi.advanceTimersByTime(100); });
    expect(layers()).toEqual([["enter", "b"]]);

    render(page("c"));
    exitLayer()!.getAnimations = () => animation("running", Infinity);
    act(() => { vi.advanceTimersByTime(400); });
    expect(layers()).toEqual([["enter", "c"]]);
  });

  it("does not animate the first page when it re-renders, unless asked to", () => {
    const enter = () => host.querySelector<HTMLElement>('[data-fancy-pt-phase="enter"]')!.style.animation;
    render(page("a", "one"));
    render(page("a", "two"));
    expect(enter()).toBe("");
    render(page("b"));
    expect(enter()).toContain("fancy-pt-blur-in");
    act(() => root.render(null));
    render(page("a", "one", { animateInitial: true }));
    expect(enter()).toContain("fancy-pt-blur-in");
  });

  it("hides the outgoing page for reduced motion", () => {
    render(page("a"));
    const css = document.querySelector("style[data-fancy-pt-styles]")!.textContent!;
    const reduced = css.slice(css.indexOf("prefers-reduced-motion"));
    expect(reduced).toMatch(/\[data-fancy-pt-phase="exit"\]\s*\{\s*display:\s*none\s*!important/);
  });

  it("is not ended early by an animation inside the outgoing page", () => {
    render(page("a", <b>spin</b>));
    render(page("b"));
    end(exitLayer()!.querySelector("b")!);
    expect(layers()).toHaveLength(2);
  });

  it("going back during the fade shows the page once, drawn new", () => {
    render(page("a", <i>old</i>));
    const old = host.querySelector("i");
    render(page("b"));
    render(page("a", <i>new</i>));
    expect(layers()).toEqual([["enter", "new"], ["exit", "b"]]);
    expect(host.contains(old)).toBe(false);
    end(exitLayer()!);
    expect(layers()).toEqual([["enter", "new"]]);
    expect(error).not.toHaveBeenCalled();
  });

  // React may throw a render away and start again: here the page going back is
  // still loading. Nothing from the abandoned render may survive.
  it("going back to a page that is still loading leaves one page and no duplicate keys", async () => {
    let ready = false;
    let release = () => {};
    const loading = new Promise<void>((resolve) => { release = () => { ready = true; resolve(); }; });
    const Slow = () => { if (!ready) throw loading; return <i>new</i>; };
    let go: (next: { key: string; node: ReactElement }) => void = () => {};
    const App = () => {
      const [at, set] = useState({ key: "a", node: <i>old</i> });
      go = set;
      return page(at.key, at.node);
    };
    render(<App />);
    act(() => go({ key: "b", node: <i>b</i> }));
    await act(async () => { startTransition(() => go({ key: "a", node: <Slow /> })); });
    expect(layers()).toEqual([["enter", "b"], ["exit", "old"]]);
    await act(async () => { release(); await loading; });
    expect(layers()).toEqual([["enter", "new"], ["exit", "b"]]);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(layers()).toEqual([["enter", "new"]]);
    expect(error).not.toHaveBeenCalled();
  });

  it("an earlier page's timer never removes a later one", () => {
    render(page("a"));
    render(page("b"));
    act(() => { vi.advanceTimersByTime(270); });
    render(page("c"));
    act(() => { vi.advanceTimersByTime(150); });
    expect(layers()).toEqual([["enter", "c"], ["exit", "b"]]);
  });

  it("holds nothing back with the transition set to none", () => {
    render(page("a"));
    render(page("b"));
    render(page("c", "c", { transition: "none" }));
    expect(layers()).toEqual([["enter", "c"]]);
  });
});
