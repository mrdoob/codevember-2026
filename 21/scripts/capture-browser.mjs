// Records the video in a Chrome started with --remote-debugging-port (9226 by
// default) and a small window (--window-size=520,220), with the receiver
// (capture-server.py) listening; then its soundtrack, posted to the receiver
// too. Each call opens its own short connection with a timeout: one
// long-lived connection stalled silently on long jobs (day 19).
//   The page is loaded here, small, and the page's garbage collected in full
// every 300 ms while it builds (spent buffers let go at once: on day 20 its
// memory peaked as it started); once it has settled, the window is brought to
// 1024 × 1024 (sized, not emulated: an emulation would end with the
// connection that set it), and the capture runs, collected every two seconds.
//   node scripts/capture-browser.mjs [port] [receiver] [page]
import { setTimeout as delay } from 'node:timers/promises';

const port = Number(process.argv[2] || 9226), receiver = process.argv[3] || 'http://127.0.0.1:8040';
const address = process.argv[4] || 'http://localhost:8021/?clean&length=45';
if (!address.startsWith('http://localhost:8021/')) throw new Error('The page must be served from http://localhost:8021/, the receiver\'s origin');

async function findPage() {
  for (let attempt = 0; ; attempt++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(p => p.type === 'page');
      if (page) return page;
    } catch (error) {
      if (attempt >= 30) throw error;
    }
    if (attempt >= 30) throw new Error('No page in the recording browser');
    await delay(2000);
  }
}
async function call(method, params = {}, timeout = 30000, browser = false) {
  const url = browser ? (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl : (await findPage()).webSocketDebuggerUrl;
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('Could not connect to the page')); });
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out`)), timeout);
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== 1) return;
        clearTimeout(timer);
        message.error ? reject(new Error(message.error.message)) : resolve(message.result);
      };
      socket.send(JSON.stringify({ id: 1, method, params }));
    });
  } finally { socket.close(); }
}
async function evaluate(expression, timeout) {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    } catch (error) {
      if (attempt >= 3 || !/timed out|connect/.test(error.message)) throw error;
      await delay(2000);
    }
  }
}

let collecting = 300;
const collector = (async () => {
  while (collecting) {
    try { await call('HeapProfiler.collectGarbage', {}, 5000); } catch {}
    await delay(collecting);
  }
})();
try {
  await call('Page.navigate', { url: address });
  for (let attempt = 0; ; attempt++) {
    await delay(2000);
    let ready = false;
    try { ready = await evaluate('!!window.bolt?.ready', 10000); } catch {}
    if (ready) break;
    if (attempt >= 90) throw new Error('Bolt did not load in three minutes');
  }
  await delay(5000);
  // The window's size less the page's is its frame; add that to 1024².
  for (let attempt = 0; ; attempt++) {
    const size = await evaluate('({ w: innerWidth, h: innerHeight, ow: outerWidth, oh: outerHeight, dpr: devicePixelRatio })');
    if (size.w === 1024 && size.h === 1024 && size.dpr === 1) break;
    if (attempt === 3 || size.dpr !== 1) throw new Error(`Could not size the page to 1024 × 1024 at scale 1: ${JSON.stringify(size)}`);
    const { windowId } = await call('Browser.getWindowForTarget', { targetId: (await findPage()).id }, 30000, true);
    await call('Browser.setWindowBounds', { windowId, bounds: { width: 1024 + size.ow - size.w, height: 1024 + size.oh - size.h } }, 30000, true);
    await delay(1500);
  }
  await delay(3000);
  collecting = 2000;
  await evaluate(`(async () => { window.capturePromise = (await import('./scripts/capture-video.js')).captureVideo({ receiver: ${JSON.stringify(receiver)} }); capturePromise.catch(console.error); return true; })()`);
  for (;;) {
    await delay(5000);
    const progress = await evaluate('({ status: captureProgress.status, frame: captureProgress.frame, total: captureProgress.totalFrames, error: captureProgress.error, result: captureProgress.result, sound: captureProgress.sound })');
    console.log(JSON.stringify(progress));
    if (progress.status === 'complete') break;
    if (['failed', 'cancelled'].includes(progress.status)) throw new Error(progress.error);
  }
} finally {
  collecting = 0; await collector;
}
