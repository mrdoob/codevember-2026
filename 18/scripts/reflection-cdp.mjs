// Small dependency-free CDP client for the reflection experiments.
// Start an isolated Chrome with --remote-debugging-port=9228 first.
import { pathToFileURL } from 'node:url';

export async function connect(port = 9228) {
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find(p => p.type === 'page' && /^http:\/\/localhost:8/.test(p.url));
  if (!page) throw new Error('No local experiment page in the debugging browser');
  const socket = new WebSocket(page.webSocketDebuggerUrl), pending = new Map(), events = [];
  let id = 0;
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) { events.push(message); return; }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id); clearTimeout(request.timer);
    message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result);
  };
  const call = (method, params = {}, timeout = 120000) => new Promise((resolve, reject) => {
    const key = ++id;
    const timer = setTimeout(() => { pending.delete(key); reject(new Error(`${method} timed out`)); }, timeout);
    pending.set(key, { resolve, reject, timer });
    socket.send(JSON.stringify({ id: key, method, params }));
  });
  const evaluate = async (expression, timeout) => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await call('Runtime.enable');
  return { call, evaluate, events, close: () => socket.close() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = await connect();
  try { console.log(JSON.stringify(await client.evaluate(process.argv[2] || 'window.cathedral?.inspect()'))); }
  finally { client.close(); }
}
