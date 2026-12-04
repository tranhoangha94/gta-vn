// Rebindable controls: every action has two key slots, saved in localStorage.
// Esc (pause) and the mouse are fixed and only listed.
export const ACTIONS = [
  { id: 'forward', label: 'Tiến / ga', keys: ['KeyW', 'ArrowUp'] },
  { id: 'back', label: 'Lùi / phanh', keys: ['KeyS', 'ArrowDown'] },
  { id: 'left', label: 'Sang trái', keys: ['KeyA', 'ArrowLeft'] },
  { id: 'right', label: 'Sang phải', keys: ['KeyD', 'ArrowRight'] },
  { id: 'jump', label: 'Nhảy · phanh tay', keys: ['Space', null] },
  { id: 'sprint', label: 'Chạy · nitro', keys: ['ShiftLeft', 'ShiftRight'] },
  { id: 'enter', label: 'Lên / xuống xe', keys: ['KeyF', null] },
  { id: 'dragon', label: 'Hóa rồng / đáp xuống', keys: ['KeyG', null] },
  { id: 'descend', label: 'Rồng bay xuống', keys: ['KeyQ', null] },
  { id: 'horn', label: 'Còi', keys: ['KeyH', null] },
  { id: 'lights', label: 'Bật / tắt đèn xe', keys: ['KeyL', null] },
  { id: 'reset', label: 'Lật xe / thoát kẹt', keys: ['KeyR', null] },
  { id: 'camera', label: 'Đổi góc camera', keys: ['KeyC', null] },
  { id: 'photo', label: 'Ẩn HUD (chụp ảnh)', keys: ['KeyP', null] },
  { id: 'help', label: 'Xem bảng phím', keys: ['Tab', null] },
];
export const FIXED = [
  { label: 'Xoay camera', key: 'Chuột' },
  { label: 'Thu / phóng camera', key: 'Lăn chuột' },
  { label: 'Tạm dừng · cài đặt', key: 'Esc' },
];

const KEY = 'realcity.keys';
export const bindings = {};
function loadBindings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* default keys */ }
  for (const a of ACTIONS) {
    const s = saved[a.id];
    bindings[a.id] = Array.isArray(s) && s.length === 2 ? s.slice() : a.keys.slice();
  }
}
loadBindings();
const save = () => localStorage.setItem(KEY, JSON.stringify(bindings));

export function resetBindings() {
  for (const a of ACTIONS) bindings[a.id] = a.keys.slice();
  save();
}

// Put `code` in a slot; a key can only do one thing, so it is taken off any other action.
export function bind(id, slot, code) {
  if (code) for (const a of ACTIONS) bindings[a.id] = bindings[a.id].map((c) => (c === code ? null : c));
  bindings[id][slot] = code;
  save();
}

const NAMES = {
  Space: 'Space', ShiftLeft: 'Shift trái', ShiftRight: 'Shift phải', ControlLeft: 'Ctrl trái', ControlRight: 'Ctrl phải',
  AltLeft: 'Alt trái', AltRight: 'Alt phải', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Tab: 'Tab',
  Enter: 'Enter', Backspace: 'Backspace', CapsLock: 'Caps Lock', Backquote: '`', Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
};
export function keyName(code) {
  if (!code) return '—';
  if (NAMES[code]) return NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}
// "W / ↑"
export function keysText(id) {
  const ks = bindings[id].filter(Boolean).map(keyName);
  return ks.length ? ks : ['—'];
}
