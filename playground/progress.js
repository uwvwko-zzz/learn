const el = id => document.getElementById(id);
const bar = el('loadBar'), text = el('loadText'), percent = el('loadPercent'),
      overlay = el('loading');
const known = {
  'mujoco.wasm': 10143561,
  'ort-wasm-simd-threaded.wasm': 11246032,
  'dog27.xml': 16647
};
let total = 0, loaded = 0, done = false;

function sizeOf(response) {
  return Number(response.headers.get('Content-Length')) ||
    known[response.url.split('/').pop().split('?')[0]] || 0;
}
function update(name) {
  if (!total || done) return;
  const value = Math.min(100, Math.round(loaded / total * 100));
  bar.style.width = value + '%';
  percent.textContent = value + '%';
  text.textContent = name ? `正在加载 ${name}…` : '准备仿真环境…';
}
export function beginLoad() {
  total = loaded = 0;
  done = false;
  overlay.hidden = false;
  overlay.classList.remove('done');
  update('仿真引擎');
}
export function loadDone() {
  done = true;
  loaded = total;
  update('加载完成');
  text.textContent = '仿真已就绪';
  overlay.classList.add('done');
  setTimeout(() => { overlay.hidden = true; }, 380);
}
export function watchFetch() {
  const original = fetch.bind(globalThis);
  let lastName = '';
  globalThis.fetch = async (...args) => {
    const response = await original(...args);
    if (!response.ok || !response.body?.getReader) return response;
    const size = sizeOf(response);
    lastName = response.url.split('/').pop().split('?')[0] || lastName;
    if (size) total += size;
    update(lastName);
    if (!size) return response;
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const {value, done: end} = await reader.read();
      if (end) break;
      chunks.push(value);
      received += value.length;
      loaded += value.length;
      update(lastName);
    }
    loaded += size - received;
    update(lastName);
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return new Response(bytes, {status: response.status, statusText: response.statusText, headers: response.headers});
  };
}
