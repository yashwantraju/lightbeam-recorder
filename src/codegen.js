export function generatePlaywrightJs(steps) {
  if (!steps || !steps.length) {
    return '// Click "Record" or write a Lightbeam script here.\n';
  }

  const lines = ['/// <reference path="./lightbeam.d.ts" />', ''];
  for (const step of steps) {
    if (!step.actions || !step.actions.length) continue;
    lines.push(`await step(${JSON.stringify(step.name)}, async () => {`);
    for (const act of step.actions) {
      switch (act.type) {
        case 'goto':
          lines.push(`  await page.goto(${JSON.stringify(act.url)});`);
          break;
        case 'click':
          lines.push(`  await page.click(${JSON.stringify(act.selector)});`);
          break;
        case 'fill':
          lines.push(
            `  await page.fill(${JSON.stringify(act.selector)}, ${JSON.stringify(act.value ?? '')});`
          );
          break;
        case 'press':
          lines.push(`  await page.press(${JSON.stringify(act.key || 'Enter')});`);
          break;
        case 'waitForTimeout':
          lines.push(`  await page.waitForTimeout(${Number(act.ms) || 1000});`);
          break;
      }
    }
    lines.push('});', '');
  }
  return lines.join('\n');
}

export function generatePlaywrightTest(steps) {
  if (!steps || !steps.length) {
    return "// Click \"Record\" or write a @playwright/test spec here.\n";
  }

  const lines = [
    "import { test } from '@playwright/test';",
    '',
    "test('recorded flow', async ({ page }) => {"
  ];
  for (const step of steps) {
    if (!step.actions || !step.actions.length) continue;
    lines.push(`  await test.step(${JSON.stringify(step.name)}, async () => {`);
    for (const act of step.actions) {
      switch (act.type) {
        case 'goto':
          lines.push(`    await page.goto(${JSON.stringify(act.url)});`);
          break;
        case 'click':
          lines.push(`    await page.locator(${JSON.stringify(act.selector)}).click();`);
          break;
        case 'fill':
          lines.push(
            `    await page.locator(${JSON.stringify(act.selector)}).fill(${JSON.stringify(act.value ?? '')});`
          );
          break;
        case 'press':
          lines.push(`    await page.keyboard.press(${JSON.stringify(act.key || 'Enter')});`);
          break;
        case 'waitForTimeout':
          lines.push(`    await page.waitForTimeout(${Number(act.ms) || 1000});`);
          break;
      }
    }
    lines.push('  });', '');
  }
  lines.push('});', '');
  return lines.join('\n');
}

export function generateWptScript(steps, options = {}) {
  const clickCmd = options.wptClickAndWait === false ? 'click' : 'clickAndWait';
  if (!steps || !steps.length) {
    return '// Click "Record" or write a WPT script here.\n';
  }

  const lines = ['// WebPageTest-style script for lightbeam'];
  for (const step of steps) {
    if (!step.actions || !step.actions.length) continue;
    lines.push(`setEventName\t${step.name}`);
    for (const act of step.actions) {
      switch (act.type) {
        case 'goto':
          lines.push(`navigate\t${act.url}`);
          break;
        case 'click':
          lines.push(`${clickCmd}\t${act.selector}`);
          break;
        case 'fill':
          lines.push(`setValue\t${act.selector}\t${act.value ?? ''}`);
          break;
        case 'press':
          lines.push(
            `exec\tdocument.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(act.key || 'Enter')}, bubbles: true }))`
          );
          break;
        case 'waitForTimeout': {
          const secs = ((Number(act.ms) || 1000) / 1000).toFixed(2).replace(/\.00$/, '');
          lines.push(`sleep\t${secs}`);
          break;
        }
      }
    }
  }
  return lines.join('\n') + '\n';
}

function unquote(raw) {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try {
      if (s.startsWith('"')) return JSON.parse(s);
      return s.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
}

function splitArgs(rawArgs) {
  const args = [];
  let cur = '';
  let quote = null;
  let escaped = false;
  for (const ch of rawArgs) {
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      cur += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ',') {
      args.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

export function parseScriptToSteps(source, format) {
  const steps = [];
  const errors = [];
  let currentStep = null;

  const ensureStep = (name = 'Script') => {
    if (!currentStep) {
      currentStep = { id: `ed-${steps.length + 1}`, name, actions: [] };
      steps.push(currentStep);
    }
    return currentStep;
  };

  const lines = source.split(/\r?\n/);

  if (format === 'wpt') {
    const supported = new Set([
      'seteventname',
      'navigate',
      'sleep',
      'click',
      'clickandwait',
      'setvalue',
      'exec',
      'execandwait',
      'addheader',
      'setheader',
      'resetheaders',
      'logdata',
      'combinesteps',
      'waitforcomplete',
      'setabm',
      'setactivitytimeout'
    ]);

    lines.forEach((raw, idx) => {
      const line = raw.trim();
      if (!line || line.startsWith('//') || line.startsWith('#')) return;
      const parts = line.includes('\t') ? line.split('\t') : line.split(/\s+/);
      const cmd = parts[0].trim().toLowerCase();
      const target = (parts[1] || '').trim();
      const value = parts.slice(2).join('\t').trim();

      if (!supported.has(cmd)) {
        errors.push(`Line ${idx + 1}: Unsupported WPT command "${parts[0]}"`);
        return;
      }

      if (cmd === 'seteventname') {
        currentStep = { id: `ed-${steps.length + 1}`, name: target || `Step ${steps.length + 1}`, actions: [] };
        steps.push(currentStep);
      } else if (cmd === 'navigate') {
        ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'goto', url: target });
      } else if (cmd === 'click' || cmd === 'clickandwait') {
        ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'click', selector: target });
        if (cmd === 'clickandwait') {
          ensureStep().actions.push({ id: `ed-a-${idx}-w`, type: 'waitForTimeout', ms: 1000 });
        }
      } else if (cmd === 'setvalue') {
        ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'fill', selector: target, value });
      } else if (cmd === 'sleep') {
        const ms = Math.max(0, Math.round((parseFloat(target) || 1) * 1000));
        ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'waitForTimeout', ms });
      }
    });

    return { steps, errors };
  }

  // Playwright-style .js parser + basic brace balance check
  let braceBalance = 0;
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith('//')) return;

    for (const ch of line) {
      if (ch === '{') braceBalance++;
      if (ch === '}') braceBalance--;
    }

    const stepMatch = line.match(/^(?:await\s+)?(?:test\.)?step\((.+),\s*async\s*\(\)\s*=>\s*\{/);
    if (stepMatch) {
      currentStep = {
        id: `ed-${steps.length + 1}`,
        name: unquote(stepMatch[1]) || `Step ${steps.length + 1}`,
        actions: []
      };
      steps.push(currentStep);
      return;
    }

    const locClickMatch = line.match(/^(?:await\s+)?page\.locator\((.+)\)\.click\(\);?$/);
    if (locClickMatch) {
      ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'click', selector: unquote(locClickMatch[1]) });
      return;
    }

    const locFillMatch = line.match(/^(?:await\s+)?page\.locator\((.+)\)\.fill\((.+)\);?$/);
    if (locFillMatch) {
      ensureStep().actions.push({
        id: `ed-a-${idx}`,
        type: 'fill',
        selector: unquote(locFillMatch[1]),
        value: unquote(locFillMatch[2])
      });
      return;
    }

    const kbPressMatch = line.match(/^(?:await\s+)?page\.keyboard\.press\((.+)\);?$/);
    if (kbPressMatch) {
      ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'press', key: unquote(kbPressMatch[1]) });
      return;
    }

    const pageMatch = line.match(/^(?:await\s+)?page\.(\w+)\((.*)\);?$/);
    if (pageMatch) {
      const method = pageMatch[1];
      const args = splitArgs(pageMatch[2]);
      if (method === 'goto' && args[0]) {
        ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'goto', url: unquote(args[0]) });
      } else if (method === 'click' && args[0]) {
        ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'click', selector: unquote(args[0]) });
      } else if (method === 'fill' && args[0]) {
        ensureStep().actions.push({
          id: `ed-a-${idx}`,
          type: 'fill',
          selector: unquote(args[0]),
          value: args[1] !== undefined ? unquote(args[1]) : ''
        });
      } else if (method === 'press' && args[0]) {
        ensureStep().actions.push({ id: `ed-a-${idx}`, type: 'press', key: unquote(args[0]) });
      } else if (method === 'waitForTimeout' && args[0]) {
        ensureStep().actions.push({
          id: `ed-a-${idx}`,
          type: 'waitForTimeout',
          ms: Number(args[0]) || 1000
        });
      }
    }
  });

  if (braceBalance !== 0) {
    errors.push('Unbalanced curly braces { } in script');
  }

  return { steps, errors };
}
