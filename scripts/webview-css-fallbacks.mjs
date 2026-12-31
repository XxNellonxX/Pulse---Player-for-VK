// Adds legacy-WebView fallbacks for CSS color-mix() rules.
// Android 12 devices without a Play-updated WebView run Chromium 91, which
// parses color-mix() but resolves it to an invalid computed value. A plain
// fallback;color-mix() pair therefore does not work there. Every affected rule
// gets an adjacent @supports not(...) rule with compatible colors instead.
// Modern WebViews ignore those blocks, older ones apply them in cascade order.
// Run: node scripts/webview-css-fallbacks.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const cssDir = path.join(root, 'src');
const checkOnly = process.argv.includes('--check');
const MARK_START = '/* @legacy-fallback-start */';
const MARK_END = '/* @legacy-fallback-end */';
const SUPPORTS_BLOCK = '@supports not (color: color-mix(in srgb, #fff, #000))';

const RGB_VARS = {
  '--bg': '--bg-rgb',
  '--panel': '--panel-rgb',
  '--panel-2': '--panel-2-rgb',
  '--panel-3': '--panel-3-rgb',
  '--line': '--line-rgb',
  '--muted': '--muted-rgb',
  '--subtle': '--subtle-rgb',
  '--text': '--text-rgb',
  '--accent': '--accent-rgb',
};
const NEUTRAL_VARS = new Set(['--bg', '--panel', '--panel-2', '--panel-3', '--line']);
const GROUPING_AT_RULES = new Set(['@media', '@supports', '@container', '@layer', '@scope']);

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function parseOperand(raw) {
  let text = raw.trim();
  let percent = null;
  const pct = text.match(/^(.*?)\s+(-?\d+(?:\.\d+)?)%$/);
  if (pct) { text = pct[1].trim(); percent = Number(pct[2]); }
  const variable = text.match(/^var\(\s*(--[\w-]+)\s*(?:,.*)?\)$/i);
  return { text, percent, variable: variable ? variable[1] : null };
}

function hexToRgb(hex) {
  if (!/^#[0-9a-f]{3,8}$/i.test(hex)) return null;
  let value = hex.slice(1);
  if (value.length === 3 || value.length === 4) value = [...value].map(c => c + c).join('');
  if (value.length === 6 || value.length === 8) {
    return {
      rgb: [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)],
      alpha: value.length === 8 ? parseInt(value.slice(6, 8), 16) / 255 : 1,
    };
  }
  return null;
}

function rgbChannelForVariable(variable) {
  if (RGB_VARS[variable]) return `var(${RGB_VARS[variable]})`;
  if (variable === '--accent-ink') return 'var(--bg-rgb)';
  if (variable === '--preview-panel') return 'var(--panel-rgb)';
  if (variable === '--preview-line') return 'var(--line-rgb)';
  if (variable === '--danger') return '255, 139, 125';
  if (variable === '--scroll-thumb') return 'var(--text-rgb)';
  return 'var(--accent-rgb)';
}

function withAlpha(color, alpha) {
  const hex = hexToRgb(color);
  if (hex) {
    const [r, g, b] = hex.rgb;
    return `rgba(${r}, ${g}, ${b}, ${Number((hex.alpha * alpha).toFixed(4))})`;
  }
  if (color.startsWith('var(')) {
    const variable = parseOperand(color).variable;
    if (variable) return `rgba(${rgbChannelForVariable(variable)}, ${Number(alpha.toFixed(4))})`;
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/i);
  if (rgb) {
    const channels = splitTopLevel(rgb[1], ',').map(part => part.trim());
    const baseAlpha = channels.length === 4 ? Number(channels[3]) : 1;
    return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${Number((baseAlpha * alpha).toFixed(4))})`;
  }
  if (color === 'white') return `rgba(255, 255, 255, ${alpha})`;
  if (color === 'black') return `rgba(0, 0, 0, ${alpha})`;
  return 'transparent';
}

function solidFallback(operand, weight) {
  if (operand.variable) {
    if (RGB_VARS[operand.variable] || operand.variable === '--danger' || operand.variable === '--accent-ink') return operand.text;
    return weight >= 0.5 ? operand.text : null;
  }
  if (operand.text === 'white') return '#fff';
  if (operand.text === 'black') return '#000';
  return operand.text;
}

function replaceColorMix(value, property) {
  let output = '';
  let cursor = 0;
  for (;;) {
    const lower = value.toLowerCase();
    const start = lower.indexOf('color-mix(', cursor);
    if (start === -1) { output += value.slice(cursor); break; }
    output += value.slice(cursor, start);
    let depth = 0;
    let end = start;
    for (; end < value.length; end += 1) {
      if (value[end] === '(') depth += 1;
      else if (value[end] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (end >= value.length) { output += value.slice(start); break; }
    const inner = replaceColorMix(value.slice(start + 10, end), property);
    const parts = splitTopLevel(inner, ',');
    const operands = parts.slice(1).map(parseOperand);
    if (operands.length !== 2) { output += value.slice(start, end + 1); cursor = end + 1; continue; }
    const [a, b] = operands;
    let wa = a.percent;
    let wb = b.percent;
    if (wa == null && wb == null) { wa = 50; wb = 50; }
    else if (wa == null) wa = 100 - wb;
    else if (wb == null) wb = 100 - wa;
    const total = wa + wb || 100;
    wa = Math.max(0, wa) / total;
    wb = Math.max(0, wb) / total;

    let fallback;
    if (a.text === 'transparent' || b.text === 'transparent') {
      const colorOperand = a.text === 'transparent' ? b : a;
      const weight = a.text === 'transparent' ? wb : wa;
      fallback = colorOperand.text === 'transparent' ? 'transparent' : withAlpha(colorOperand.text, weight);
    } else {
      const accentIsA = a.variable === '--accent';
      const accentIsB = b.variable === '--accent';
      const backgroundLike = property.startsWith('background');
      if (backgroundLike && (accentIsA || accentIsB)) {
        const accentWeight = accentIsA ? wa : wb;
        const other = accentIsA ? b : a;
        const otherIsNeutral = other.variable ? NEUTRAL_VARS.has(other.variable) : (other.text === '#000' || other.text === '#000000');
        if (accentWeight < 0.5 && otherIsNeutral) fallback = `rgba(var(--accent-rgb), ${Number(accentWeight.toFixed(4))})`;
      }
      if (!fallback) {
        const dominant = wa >= wb ? a : b;
        fallback = solidFallback(dominant, Math.max(wa, wb)) || 'var(--panel-2)';
      }
    }
    output += fallback;
    cursor = end + 1;
  }
  return output;
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

function fallbacksForDeclarations(inner) {
  const declarations = [];
  let start = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i <= inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if ((ch === ';' && depth === 0) || i === inner.length) {
      declarations.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  const parsed = declarations.map(raw => {
    const clean = stripComments(raw).trim();
    const colon = clean.indexOf(':');
    if (colon === -1) return null;
    return { prop: clean.slice(0, colon).trim(), value: clean.slice(colon + 1).trim() };
  }).filter(Boolean);
  const lastIndex = new Map();
  parsed.forEach((item, index) => lastIndex.set(item.prop.toLowerCase(), index));
  const output = [];
  parsed.forEach((item, index) => {
    if (!/color-mix\(/i.test(item.value)) return;
    if (lastIndex.get(item.prop.toLowerCase()) !== index) return;
    const fallback = replaceColorMix(item.value, item.prop.toLowerCase());
    if (!fallback || fallback === item.value || /color-mix\(/i.test(fallback)) return;
    output.push(`${item.prop}: ${fallback};`);
  });
  return output;
}

function findBlockEnd(css, openIndex, limit) {
  let depth = 0;
  let quote = '';
  for (let i = openIndex; i < limit; i += 1) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) return limit - 1;
      i = end + 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return limit - 1;
}

function lineIndentAt(css, index) {
  const lineStart = css.lastIndexOf('\n', index) + 1;
  return css.slice(lineStart, index).match(/^[ \t]*/)?.[0] || '';
}

function transformRange(css, start, end) {
  let output = '';
  let count = 0;
  let i = start;
  while (i < end) {
    let quote = '';
    let parens = 0;
    let brackets = 0;
    let j = i;
    let delimiter = '';
    for (; j < end; j += 1) {
      const ch = css[j];
      if (quote) {
        if (ch === '\\') j += 1;
        else if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '/' && css[j + 1] === '*') {
        const close = css.indexOf('*/', j + 2);
        if (close === -1) { j = end; break; }
        j = close + 1;
        continue;
      }
      if (ch === '(') parens += 1;
      else if (ch === ')') parens -= 1;
      else if (ch === '[') brackets += 1;
      else if (ch === ']') brackets -= 1;
      else if (ch === ';' && parens === 0 && brackets === 0) { delimiter = ';'; break; }
      else if (ch === '{' && parens === 0 && brackets === 0) { delimiter = '{'; break; }
    }
    if (j >= end) { output += css.slice(i, end); break; }
    if (delimiter === ';') {
      output += css.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    const close = findBlockEnd(css, j, end);
    const prelude = css.slice(i, j);
    const trimmed = stripComments(prelude).trim();
    const whole = css.slice(i, close + 1);
    const atMatch = trimmed.match(/^@([\w-]+)/);
    if (atMatch) {
      const atName = `@${atMatch[1].toLowerCase()}`;
      if (GROUPING_AT_RULES.has(atName) && !/color-mix\(/i.test(trimmed)) {
        const inner = css.slice(j + 1, close);
        const sub = transformRange(inner, 0, inner.length);
        output += css.slice(i, j + 1) + sub.output + '}';
        count += sub.count;
      } else {
        output += whole;
      }
    } else {
      output += whole;
      const fallbacks = fallbacksForDeclarations(css.slice(j + 1, close));
      if (fallbacks.length) {
        const indent = lineIndentAt(css, i);
        const selector = trimmed.replace(/\s+/g, ' ');
        output += `\n${indent}${MARK_START}\n${indent}${SUPPORTS_BLOCK} {\n${indent}  ${selector} { ${fallbacks.join(' ')} }\n${indent}}\n${indent}${MARK_END}\n`;
        count += fallbacks.length;
      }
    }
    i = close + 1;
  }
  return { output, count };
}

function undoInlineFallbacks(css) {
  const regex = /([a-zA-Z-]+)(\s*:\s*)([^;{}]*color-mix\([^;{}]*);/g;
  const removals = [];
  let match;
  while ((match = regex.exec(css)) !== null) {
    const [, prop, colon, value] = match;
    const fallback = replaceColorMix(value, prop.toLowerCase());
    if (!fallback || fallback === value || fallback.includes('color-mix(')) continue;
    const expected = `${prop}${colon}${fallback};`;
    const start = match.index - expected.length;
    if (start >= 0 && css.slice(start, match.index) === expected) removals.push([start, match.index]);
  }
  if (!removals.length) return css;
  let output = '';
  let cursor = 0;
  for (const [start, end] of removals) {
    if (start < cursor) continue;
    output += css.slice(cursor, start);
    cursor = end;
  }
  output += css.slice(cursor);
  return output;
}

function transform(css) {
  let cleaned = css;
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const marked = new RegExp(`${escape(MARK_START)}[\\s\\S]*?${escape(MARK_END)}`, 'g');
  cleaned = cleaned.replace(marked, '').replace(/\n{3,}/g, '\n\n');
  cleaned = undoInlineFallbacks(cleaned);
  const { output, count } = transformRange(cleaned, 0, cleaned.length);
  return { result: output, count };
}

const files = fs.readdirSync(cssDir).filter(name => name.endsWith('.css') && name !== 'WebViewLegacy.css').sort();
let changed = 0;
let declarations = 0;
for (const file of files) {
  const full = path.join(cssDir, file);
  const original = fs.readFileSync(full, 'utf8');
  if (!original.includes('color-mix(') && !original.includes(MARK_START)) continue;
  const { result, count } = transform(original);
  if (result === original) continue;
  changed += 1;
  declarations += count;
  if (!checkOnly) fs.writeFileSync(full, result, 'utf8');
  console.log(`${file}: +${count} legacy fallback declarations`);
}
console.log(`${checkOnly ? 'Needs fallbacks' : 'Updated'}: ${changed} files, ${declarations} declarations`);
if (checkOnly && changed) process.exitCode = 1;
