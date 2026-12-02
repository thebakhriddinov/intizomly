function getCleanAnnouncementText(msg) {
  if (!msg) return '';
  if (typeof msg === 'object') {
    return String(msg.text || msg.message || '').trim();
  }

  if (typeof msg === 'string') {
    let current = msg.trim();

    // 1. Unwrap outer stringified quotes
    if ((current.startsWith('"') && current.endsWith('"')) || (current.startsWith("'") && current.endsWith("'"))) {
      try {
        const unquoted = JSON.parse(current);
        if (typeof unquoted === 'string') current = unquoted.trim();
        else if (typeof unquoted === 'object' && unquoted !== null) {
          if (unquoted.text !== undefined) return String(unquoted.text).trim();
          if (unquoted.message !== undefined) return String(unquoted.message).trim();
        }
      } catch {}
    }

    // 2. Loop unwrap standard JSON
    let attempts = 0;
    while (current.startsWith('{') && current.endsWith('}') && attempts < 5) {
      attempts++;
      try {
        const parsed = JSON.parse(current);
        if (parsed && typeof parsed === 'object') {
          if (parsed.text !== undefined) {
            current = String(parsed.text).trim();
          } else if (parsed.message !== undefined) {
            current = String(parsed.message).trim();
          } else {
            break;
          }
        } else {
          break;
        }
      } catch {
        break;
      }
    }

    // If step 2 already cleanly unwrapped to a non-JSON string, return it immediately
    if (!current.startsWith('{') && !current.includes('"priority"') && !current.includes('"duration_days"')) {
      return current;
    }

    // 3. Regex extraction: works on malformed JSON, unescaped JSON, or partial JSON strings
    // Matches: "text":"..." or 'text':'...' or text: "..."
    const match = current.match(/["']?(?:text|message)["']?\s*:\s*["']((?:\\.|[^"\\])*)["']/i);
    if (match && match[1]) {
      return match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
    }

    // 4. Secondary fallback: value before comma or curly brace
    const fallbackMatch = current.match(/["']?(?:text|message)["']?\s*:\s*([^,}\r\n]+)/i);
    if (fallbackMatch && fallbackMatch[1]) {
      let val = fallbackMatch[1].trim();
      val = val.replace(/^["']+|["']+$/g, '').trim();
      if (val && !['null', 'undefined', '{}'].includes(val)) {
        return val;
      }
    }

    // 5. If it still looks like a raw JSON payload with curly braces and metadata keys:
    if (current.startsWith('{') && (current.includes('"priority"') || current.includes('"duration_days"') || current.includes('"expires_at"'))) {
      let stripped = current
        .replace(/\{?\s*["'](?:priority|target|duration_days|expires_at|pushed_at|status)["']\s*:\s*[^,}]+\s*,?\s*\}?/gi, '')
        .replace(/["']\d{2}-\d{2}T[^"']+["']\s*,?\s*/gi, '')
        .replace(/["'](?:text|message)["']\s*:\s*/gi, '')
        .replace(/[{}"']/g, '')
        .trim();
      if (stripped) return stripped;
    }

    return current;
  }

  return String(msg);
}

const test1 = '{"text":"hello!","priority":"normal","target":"all","duration_days":7,"11-14T14:31:37.595Z","pushed_at":"2026-11-07T14:31:37.595Z"}';
const test2 = '{"text":"hello!","priority":"normal","target":"all","duration_days":7,"expires_at":"2026-11-14T14:49:57.101Z","pushed_at":"2026-11-07T14:49:58.362Z"}';
const test3 = '{"text":"O\'zbekiston, yangi e\'lonlar bor!","priority":"urgent"}';
const test4 = 'Oddiy sms xabar';
const test5 = JSON.stringify({ text: 'Salom "do\'stlar"!', priority: 'normal' });

console.log('Test 1 (malformed from user image 1):', getCleanAnnouncementText(test1));
console.log('Test 2 (from user image 3):', getCleanAnnouncementText(test2));
console.log('Test 3 (Uzbek with apostrophes):', getCleanAnnouncementText(test3));
console.log('Test 4 (plain text):', getCleanAnnouncementText(test4));
console.log('Test 5 (JSON.stringify with quotes):', getCleanAnnouncementText(test5));