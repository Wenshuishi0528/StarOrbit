// A flight number belongs to an attached instance, never to its shared
// model or to the orbital mission. The absence of a number hides the mark.
export const referenceShenzhou = 17;
export const validFlightNumber = (n) => Number.isInteger(n) && n >= 1 && n <= 999;
export function presetNumbers(preset) {
  if (preset !== 'full' && preset !== 'flyby') return {};
  return {
    TH_FORWARD: referenceShenzhou,
    ...(preset === 'full' ? { TH_LOWER: 16 } : {}),
  };
}
export function cleanFlightNumbers(slots, values) {
  const result = {};
  for (const [id, type] of Object.entries(slots))
    if (type === 'SZ' && validFlightNumber(values?.[id])) result[id] = values[id];
  return result;
}

// A single small control for the viewer and the assembly inspector. Use
// the numeric keyboard on phones. An invalid edit reverts on blur.
export function numberField(name, value, change) {
  const label = document.createElement('label');
  label.className = 'flight-number';
  const text = document.createElement('span');
  text.textContent = name;
  const code = document.createElement('b');
  code.textContent = 'SZ-';
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.maxLength = 3;
  input.pattern = '[0-9]{1,3}';
  input.placeholder = '—';
  input.autocomplete = 'off';
  input.value = value ?? '';
  input.oninput = () => {
    const raw = input.value.normalize('NFKC').trim();
    const n = raw ? Number(raw) : null;
    const valid = !raw || (/^[0-9]+$/.test(raw) && validFlightNumber(n));
    input.setAttribute('aria-invalid', String(!valid));
    if (!valid || value === n) return;
    value = n;
    change(n);
  };
  input.onblur = () => {
    input.value = value ?? '';
    input.removeAttribute('aria-invalid');
  };
  input.onkeydown = (ev) => {
    if (ev.key === 'Enter' && !ev.isComposing) {
      ev.preventDefault();
      input.blur();
    }
  };
  label.append(text, code, input);
  return label;
}
