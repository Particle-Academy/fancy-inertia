import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

/**
 * Page transitions for Inertia apps — a zero-dependency, CSS-driven
 * enter/exit crossfade keyed on the Inertia page.
 *
 * Two pieces:
 *   - <FancyPageTransition pageKey={url}>   the engine: wrap the page body
 *     (inside your persistent layout, NOT the whole tree, so chrome stays put).
 *   - <FancyTransitionProvider> + useFancyTransition()   optional state +
 *     localStorage persistence for a live "pick your transition" switcher.
 *
 * The engine is self-contained: it injects its own keyframes once on the
 * client and respects `prefers-reduced-motion`. No framer-motion, no peer.
 */

export const FANCY_TRANSITIONS = ["fade", "slide", "scale", "blur", "none"] as const;
export type FancyTransition = (typeof FANCY_TRANSITIONS)[number];

/** Human labels for building a switcher control. */
export const FANCY_TRANSITION_LABELS: Record<FancyTransition, string> = {
  fade: "Fade",
  slide: "Slide",
  scale: "Zoom",
  blur: "Blur",
  none: "None",
};

/** Default crossfade duration (ms). Kept in sync with the injected keyframes. */
const DEFAULT_DURATION = 280;

/** How long after `duration`, and between later looks, an exit layer is checked for a running animation. */
const EXIT_GRACE = 100;

/** Whether the layer's own animation is still going to end, and so will report it. */
function isAnimating(layer: HTMLElement | null): boolean {
  if (!layer || typeof layer.getAnimations !== "function") return false;
  return layer.getAnimations().some(
    (animation) => animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity,
  );
}

const ENTER_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const EXIT_EASE = "cubic-bezier(0.4, 0, 1, 1)";

const TRANSITION_CSS = `
@keyframes fancy-pt-fade-in { from { opacity: 0 } to { opacity: 1 } }
@keyframes fancy-pt-fade-out { from { opacity: 1 } to { opacity: 0 } }
@keyframes fancy-pt-slide-in { from { opacity: 0; transform: translate3d(24px,0,0) } to { opacity: 1; transform: none } }
@keyframes fancy-pt-slide-out { from { opacity: 1; transform: none } to { opacity: 0; transform: translate3d(-24px,0,0) } }
@keyframes fancy-pt-scale-in { from { opacity: 0; transform: scale(0.97) } to { opacity: 1; transform: none } }
@keyframes fancy-pt-scale-out { from { opacity: 1; transform: none } to { opacity: 0; transform: scale(1.02) } }
@keyframes fancy-pt-blur-in { from { opacity: 0; filter: blur(10px) } to { opacity: 1; filter: blur(0) } }
@keyframes fancy-pt-blur-out { from { opacity: 1; filter: blur(0) } to { opacity: 0; filter: blur(10px) } }
@media (prefers-reduced-motion: reduce) {
  [data-fancy-pt-layer] { animation: none !important; }
  [data-fancy-pt-phase="exit"] { display: none !important; }
}
`.trim();

// React warns about useLayoutEffect on the server in older setups; nothing is laid out there.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

let stylesInjected = false;

/** Inject the keyframes once per document, client-side only (SSR no-op). */
function useTransitionStyles(): void {
  useEffect(() => {
    if (stylesInjected || typeof document === "undefined") return;
    const el = document.createElement("style");
    el.setAttribute("data-fancy-pt-styles", "");
    el.textContent = TRANSITION_CSS;
    document.head.appendChild(el);
    stylesInjected = true;
  }, []);
}

function animationFor(
  transition: FancyTransition,
  dir: "in" | "out",
  duration: number,
): string | undefined {
  if (transition === "none") return undefined;
  const ease = dir === "in" ? ENTER_EASE : EXIT_EASE;
  return `fancy-pt-${transition}-${dir} ${duration}ms ${ease} both`;
}

// ── Provider + hook (optional — for a live switcher) ─────────────────────────

interface TransitionContextValue {
  transition: FancyTransition;
  setTransition: (t: FancyTransition) => void;
  transitions: readonly FancyTransition[];
}

const TransitionContext = createContext<TransitionContextValue | null>(null);

export interface FancyTransitionProviderProps {
  children: ReactNode;
  /** Transition used until the user picks one (or storage is read). Default `"fade"`. */
  defaultTransition?: FancyTransition;
  /** localStorage key for persisting the choice. Default `"fancy:page-transition"`. */
  storageKey?: string;
}

/**
 * Holds the active page transition + persists it to localStorage, so a
 * switcher control anywhere in the app can change how every navigation
 * animates. Wrap your Inertia `<App>` once. Optional — `<FancyPageTransition>`
 * also accepts a `transition` prop directly.
 */
export function FancyTransitionProvider({
  children,
  defaultTransition = "fade",
  storageKey = "fancy:page-transition",
}: FancyTransitionProviderProps) {
  const [transition, setTransitionState] = useState<FancyTransition>(defaultTransition);

  // Hydrate from storage AFTER first paint — keeps SSR markup deterministic
  // (first paint = default), and the choice only affects subsequent navigation.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored && (FANCY_TRANSITIONS as readonly string[]).includes(stored)) {
        setTransitionState(stored as FancyTransition);
      }
    } catch {
      /* private mode / no storage — fall back to default */
    }
  }, [storageKey]);

  const setTransition = useCallback(
    (t: FancyTransition) => {
      setTransitionState(t);
      try {
        localStorage.setItem(storageKey, t);
      } catch {
        /* ignore */
      }
    },
    [storageKey],
  );

  return (
    <TransitionContext.Provider value={{ transition, setTransition, transitions: FANCY_TRANSITIONS }}>
      {children}
    </TransitionContext.Provider>
  );
}

/** Read/set the active page transition. Requires a `<FancyTransitionProvider>` ancestor. */
export function useFancyTransition(): TransitionContextValue {
  const ctx = useContext(TransitionContext);
  if (!ctx) {
    throw new Error("useFancyTransition must be used within a <FancyTransitionProvider>.");
  }
  return ctx;
}

// ── The engine ───────────────────────────────────────────────────────────────

export interface FancyPageTransitionProps {
  /**
   * A value that changes on every navigation — Inertia's page `url` (or the
   * `key` from `<App>`'s children render-prop). The crossfade fires whenever it
   * changes.
   */
  pageKey: string | number;
  children: ReactNode;
  /** Force a transition, ignoring any `<FancyTransitionProvider>`. */
  transition?: FancyTransition;
  /** Crossfade duration (ms). Default `280`. */
  duration?: number;
  /** Animate the very first mount too. Default `false` (instant first paint). */
  animateInitial?: boolean;
  className?: string;
  style?: CSSProperties;
}

interface Layer {
  id: number;
  node: ReactNode;
  transition: FancyTransition;
}

interface Navigation {
  pageKey: string | number;
  /** Counts navigations. It keys the layers, so a page left and reopened is never confused with itself. */
  id: number;
  exiting: Layer | null;
}

/**
 * Crossfades between Inertia pages. Mount it AROUND the page body inside your
 * persistent layout so the chrome (nav/footer) stays static:
 *
 *   <main>
 *     <FancyPageTransition pageKey={url}>{children}</FancyPageTransition>
 *   </main>
 *
 * On each `pageKey` change it briefly holds the outgoing page (absolutely
 * positioned, animating out) while the incoming page animates in, then drops
 * the outgoing layer on `animationend`, or shortly after `duration` when no
 * animation runs (reduced motion, a hidden tab). The outgoing DOM is preserved
 * (matched by key) — no remount flash.
 */
export function FancyPageTransition({
  pageKey,
  children,
  transition,
  duration = DEFAULT_DURATION,
  animateInitial = false,
  className,
  style,
}: FancyPageTransitionProps) {
  useTransitionStyles();

  const ctx = useContext(TransitionContext);
  const active: FancyTransition = transition ?? ctx?.transition ?? "fade";
  const animate = active !== "none";

  // The page as it was last COMMITTED: what the outgoing layer must keep showing.
  const committed = useRef<ReactNode>(children);
  const exitLayer = useRef<HTMLDivElement>(null);
  const [stored, setNavigation] = useState<Navigation>({ pageKey, id: 0, exiting: null });

  // Detect navigation during render, in state and never in a ref: React may
  // throw a render away and start again, and a ref would keep what the
  // abandoned render wrote.
  let navigation = stored;
  if (pageKey !== stored.pageKey) {
    navigation = {
      pageKey,
      id: stored.id + 1,
      exiting: animate ? { id: stored.id, node: committed.current, transition: active } : null,
    };
    setNavigation(navigation);
  }
  const { id, exiting } = navigation;

  useIsomorphicLayoutEffect(() => {
    committed.current = children;
  });

  const exitingId = exiting?.id;
  const dropExit = useCallback((layer: number) => {
    setNavigation((now) => (now.exiting?.id === layer ? { ...now, exiting: null } : now));
  }, []);

  // `animationend` is not guaranteed, and an outgoing page must never stay. An
  // animation still running is left alone: it starts at the first frame, which
  // a slow page delays, and a host stylesheet may lengthen it.
  useEffect(() => {
    if (exitingId === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      if (isAnimating(exitLayer.current)) timer = setTimeout(look, EXIT_GRACE);
      else dropExit(exitingId);
    };
    timer = setTimeout(look, duration + EXIT_GRACE);
    return () => clearTimeout(timer);
  }, [exitingId, duration, dropExit]);

  // The first page has id 0: only a navigation animates, unless asked otherwise.
  const enterAnimate = animate && (animateInitial || id > 0);

  return (
    <div className={className} data-fancy-pt-root style={{ position: "relative", ...style }}>
      <div
        key={id}
        data-fancy-pt-layer
        data-fancy-pt-phase="enter"
        style={enterAnimate ? { animation: animationFor(active, "in", duration) } : undefined}
      >
        {children}
      </div>

      {exiting && (
        <div
          key={exiting.id}
          ref={exitLayer}
          data-fancy-pt-layer
          data-fancy-pt-phase="exit"
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            animation: animationFor(exiting.transition, "out", duration),
          }}
          onAnimationEnd={(event) => {
            // Animations inside the page bubble up here too.
            if (event.target === event.currentTarget) dropExit(exiting.id);
          }}
        >
          {exiting.node}
        </div>
      )}
    </div>
  );
}

FancyPageTransition.displayName = "FancyPageTransition";
