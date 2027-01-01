# Using fancy-inertia

Use the root entry for app providers and `setupFancyApp`, `/seo` for head
metadata, `/pwa` for the optional PWA bridge, and `/server` only in the Node SSR
entry. Optional package peers remain optional.

`createFancyServer({ resolve, port?, host? })` listens on `127.0.0.1` by default,
with port 13714. If the SSR process is on another machine or in another container
than the web app, pass an interface the web app can reach and restrict access to
that interface. The SSR process accepts page data for rendering; keep it private.
Match Laravel's `inertia.ssr.url` to the chosen host and port.

See [docs/SSR.md](docs/SSR.md) for the server and hydrating client examples.
