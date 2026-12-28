// @vitest-environment jsdom
/**
 * `createFancyServer` has no `appUpdate`: the notice only exists in the browser.
 * So the server and the browser must still build the same SHAPE of tree, or
 * React's `useId` counts differently on each side and every generated id in the
 * page mismatches on hydration.
 */
import { act, useId, type ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@inertiajs/react", () => ({
  usePage: () => ({ version: "v1", component: "Home" }),
  router: { on: () => () => {} },
}));

import { buildFancyAppTree } from "../buildFancyAppTree";

function Home() {
  const id = useId();
  return (
    <label htmlFor={id}>
      Name
      <input id={id} />
    </label>
  );
}

function FakeApp({ children }: { children?: (args: unknown) => ReactNode }) {
  return <>{children?.({ Component: Home, key: "home", props: {} })}</>;
}

// Inertia's own App is generic over the page; this stands in for it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const base = { App: FakeApp as any, props: {} as any, appRoot: false as const };

let host: HTMLElement;
let root: Root | undefined;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  vi.restoreAllMocks();
});

describe("hydrating a server-rendered page with appUpdate on", () => {
  it.each([
    ["with the page transition", {}],
    ["without the page transition", { transition: false as const }],
  ])("keeps every generated id %s", (_label, extra) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    host.innerHTML = renderToString(buildFancyAppTree({ ...base, ...extra }));
    const serverId = host.querySelector("input")!.id;
    expect(serverId).not.toBe("");

    const recovered: unknown[] = [];
    act(() => {
      root = hydrateRoot(host, buildFancyAppTree({ ...base, ...extra, appUpdate: true }), {
        onRecoverableError: (e) => recovered.push(e),
      });
    });

    expect(errors.mock.calls.map((c) => String(c[0]))).toEqual([]);
    expect(recovered).toEqual([]);
    expect(host.querySelector("input")!.id).toBe(serverId);
  });
});
