export function renderErrorPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>This page didn't load</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { font: 15px/1.5 system-ui, -apple-system, sans-serif; background: #f5f5f7; color: #192137; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .card { max-width: 28rem; width: 100%; text-align: center; padding: 2rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { color: #585d6d; margin: 0 0 1.5rem; }
      .actions { display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap; }
      a, button { padding: 0.5rem 1rem; min-height: 44px; box-sizing: border-box; display: inline-flex; align-items: center; border-radius: 0.75rem; font: inherit; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
      .primary { background: linear-gradient(#ffffff3d, transparent 78%), #ff7392; color: #172037; font-weight: 600; border-color: #e84268; box-shadow: inset 0 1px #ffffff70, 0 5px 12px -6px #ff5d8470; }
      .primary:active { background: #ff5d84; box-shadow: none; }
      .secondary { background: #fff; color: #192137; border-color: #dfe0e6; }
      @media (prefers-color-scheme: dark) {
        body { background: #141518; color: #f7f7fa; }
        p { color: #c2c2cf; }
        .primary { background: linear-gradient(#ffffff2e, transparent 78%), #ff94a5; border-color: transparent; box-shadow: inset 0 1px #ffffff75; }
        .secondary { background: #22242c; color: #f7f7fa; border-color: #464955; }
      }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>This page didn't load</h1>
      <p>Something went wrong on our end. You can try refreshing or head back home.</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">Try again</button>
        <a class="secondary" href="/">Go home</a>
      </div>
    </div>
  </body>
</html>`;
}
