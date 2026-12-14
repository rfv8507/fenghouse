// public/config.js 是給瀏覽器用的（設定 window.SITE_CONFIG），在 Worker 裡讓 window 指到 globalThis 才能共用
globalThis.window ??= globalThis;
