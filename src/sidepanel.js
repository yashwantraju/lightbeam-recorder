import {
  generatePlaywrightJs,
  generatePlaywrightTest,
  generateWptScript,
  parseScriptToSteps
} from './codegen.js';

let currentState = { status: 'idle', steps: [] };
let currentSettings = {
  defaultFormat: 'js',
  selectorMode: 'auto',
  customTestAttr: 'data-testid',
  captureKeys: true,
  wptClickAndWait: true
};
let activeFormat = 'js';
let replayingActionId = null;
let isEditorDirty = false;
let acMatches = [];
let acSelectedIdx = 0;

const JS_SNIPPETS = [
  { label: 'page.goto(url)', insert: 'await page.goto("https://example.com");', doc: 'Navigate' },
  { label: 'page.click(selector)', insert: 'await page.click("");', doc: 'Click element' },
  { label: 'page.fill(selector, text)', insert: 'await page.fill("", "");', doc: 'Fill input' },
  { label: 'page.press(key)', insert: 'await page.press("Enter");', doc: 'Key press' },
  { label: 'page.waitForSelector(sel)', insert: 'await page.waitForSelector("");', doc: 'Wait for DOM' },
  { label: 'page.waitForTimeout(ms)', insert: 'await page.waitForTimeout(1000);', doc: 'Sleep ms' },
  { label: 'page.evaluate(fn)', insert: 'await page.evaluate(() => {\n  \n});', doc: 'Run JS' },
  { label: 'page.setExtraHTTPHeaders', insert: 'await page.setExtraHTTPHeaders({ "X-Test": "1" });', doc: 'Custom headers' },
  { label: 'step(name, fn)', insert: 'await step("Step Name", async () => {\n  \n});', doc: 'Named step' }
];

const WPT_SNIPPETS = [
  { label: 'setEventName', insert: 'setEventName\tStep Name', doc: 'Start named step' },
  { label: 'navigate', insert: 'navigate\thttps://example.com', doc: 'Open URL' },
  { label: 'clickAndWait', insert: 'clickAndWait\t', doc: 'Click & wait' },
  { label: 'click', insert: 'click\t', doc: 'Click selector' },
  { label: 'setValue', insert: 'setValue\t\t', doc: 'Fill input' },
  { label: 'sleep', insert: 'sleep\t1', doc: 'Wait seconds' },
  { label: 'execAndWait', insert: 'execAndWait\t', doc: 'Run JS & wait' },
  { label: 'setHeader', insert: 'setHeader\tX-Test: 1', doc: 'Set HTTP header' },
  { label: 'resetHeaders', insert: 'resetHeaders', doc: 'Clear headers' }
];

const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const recordBtn = document.getElementById('recordBtn');
const pauseBtn = document.getElementById('pauseBtn');
const stopBtn = document.getElementById('stopBtn');
const replayBtn = document.getElementById('replayBtn');
const clearBtn = document.getElementById('clearBtn');
const addStepBtn = document.getElementById('addStepBtn');
const addWaitBtn = document.getElementById('addWaitBtn');
const newStepName = document.getElementById('newStepName');
const timeline = document.getElementById('timeline');
const codeEditor = document.getElementById('codeEditor');
const ideGutter = document.getElementById('ideGutter');
const acMenu = document.getElementById('acMenu');
const lintStatus = document.getElementById('lintStatus');
const cursorPos = document.getElementById('cursorPos');
const editedBadge = document.getElementById('editedBadge');
const syncBtn = document.getElementById('syncBtn');
const banner = document.getElementById('banner');
const copyCodeBtn = document.getElementById('copyCodeBtn');
const copyCliBtn = document.getElementById('copyCliBtn');
const downloadBtn = document.getElementById('downloadBtn');
const settingsToggleBtn = document.getElementById('settingsToggleBtn');
const settingsPanel = document.getElementById('settingsPanel');
const settingDefaultFormat = document.getElementById('settingDefaultFormat');
const settingSelectorMode = document.getElementById('settingSelectorMode');
const settingCustomAttr = document.getElementById('settingCustomAttr');
const settingCaptureKeys = document.getElementById('settingCaptureKeys');
const settingWptWait = document.getElementById('settingWptWait');

function showBanner(msg, isError = false) {
  banner.textContent = msg;
  banner.classList.toggle('error', isError);
  banner.classList.remove('hidden');
  clearTimeout(showBanner._t);
  showBanner._t = setTimeout(() => banner.classList.add('hidden'), 3500);
}

async function sendBg(msg) {
  return chrome.runtime.sendMessage(msg);
}

function getGeneratedCode(steps) {
  if (activeFormat === 'js') return generatePlaywrightJs(steps);
  if (activeFormat === 'pw') return generatePlaywrightTest(steps);
  return generateWptScript(steps, { wptClickAndWait: currentSettings.wptClickAndWait });
}

function applySettingsToUI() {
  settingDefaultFormat.value = currentSettings.defaultFormat;
  settingSelectorMode.value = currentSettings.selectorMode;
  settingCustomAttr.value = currentSettings.customTestAttr || 'data-testid';
  settingCaptureKeys.checked = currentSettings.captureKeys !== false;
  settingWptWait.checked = currentSettings.wptClickAndWait !== false;
}

function setActiveFormat(format) {
  activeFormat = format;
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.format === format);
  });
}

async function saveSettingsPatch(patch) {
  const res = await sendBg({ type: 'SAVE_SETTINGS', settings: patch });
  if (res?.settings) {
    currentSettings = res.settings;
    applySettingsToUI();
    renderCodeFromSteps(currentState.steps);
    showBanner('Settings saved.');
  }
}

function updateGutterAndLint() {
  const text = codeEditor.value;
  const lineCount = Math.max(1, text.split('\n').length);
  let gutterText = '';
  for (let i = 1; i <= lineCount; i++) {
    gutterText += i === lineCount ? String(i) : `${i}\n`;
  }
  ideGutter.textContent = gutterText;

  const { steps, errors } = parseScriptToSteps(text, activeFormat);
  if (errors.length) {
    lintStatus.textContent = `✕ ${errors[0]}`;
    lintStatus.className = 'lint-err';
  } else {
    const actionCount = steps.reduce((sum, s) => sum + s.actions.length, 0);
    lintStatus.textContent = `✓ Ready · ${steps.length} step(s), ${actionCount} action(s)`;
    lintStatus.className = 'lint-ok';
  }

  const hasActions = steps.some((s) => s.actions.length > 0);
  replayBtn.disabled = !hasActions && !currentState.steps.some((s) => s.actions.length > 0);
}

function updateCursorReadout() {
  const before = codeEditor.value.slice(0, codeEditor.selectionStart);
  const lines = before.split('\n');
  const ln = lines.length;
  const col = lines[lines.length - 1].length + 1;
  cursorPos.textContent = `Ln ${ln}, Col ${col}`;
}

function setDirty(dirty) {
  isEditorDirty = dirty;
  editedBadge.classList.toggle('hidden', !dirty);
  syncBtn.classList.toggle('hidden', !dirty);
}

function renderCodeFromSteps(steps) {
  if (isEditorDirty) return;
  codeEditor.value = getGeneratedCode(steps);
  updateGutterAndLint();
  updateCursorReadout();
}

function render() {
  const { status, steps } = currentState;

  statusDot.className = 'brand-dot';
  if (status === 'recording') {
    statusDot.classList.add('recording');
    statusText.textContent = 'Recording · Interacting with page...';
    recordBtn.classList.add('hidden');
    pauseBtn.classList.remove('hidden');
    pauseBtn.textContent = '❚❚ Pause';
    stopBtn.classList.remove('hidden');
  } else if (status === 'paused') {
    statusDot.classList.add('paused');
    statusText.textContent = 'Paused · Click Resume to continue';
    recordBtn.classList.add('hidden');
    pauseBtn.classList.remove('hidden');
    pauseBtn.textContent = '● Resume';
    stopBtn.classList.remove('hidden');
  } else {
    statusText.textContent = steps.length
      ? `Idle · ${steps.length} step(s) recorded`
      : 'Idle · Ready to record or script';
    recordBtn.classList.remove('hidden');
    recordBtn.textContent = steps.length ? '● Append' : '● Record';
    pauseBtn.classList.add('hidden');
    stopBtn.classList.add('hidden');
  }

  renderTimeline(steps);
  renderCodeFromSteps(steps);
}

function renderTimeline(steps) {
  timeline.innerHTML = '';
  if (!steps.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      'Press Record to capture clicks & inputs, or switch to Code mode to write a script with autocomplete (Ctrl+Space).';
    timeline.appendChild(empty);
    return;
  }

  steps.forEach((step, idx) => {
    const card = document.createElement('div');
    card.className = 'step-card';

    const header = document.createElement('div');
    header.className = 'step-header';

    const badge = document.createElement('span');
    badge.className = 'step-badge';
    badge.textContent = `Step ${idx + 1}`;

    const titleInput = document.createElement('input');
    titleInput.className = 'step-title-input';
    titleInput.value = step.name;
    titleInput.addEventListener('change', async () => {
      const res = await sendBg({
        type: 'RENAME_STEP',
        stepId: step.id,
        name: titleInput.value
      });
      if (res?.state) {
        currentState = res.state;
        setDirty(false);
        renderCodeFromSteps(currentState.steps);
      }
    });

    const delStepBtn = document.createElement('button');
    delStepBtn.className = 'btn btn-ghost btn-xs';
    delStepBtn.textContent = '×';
    delStepBtn.title = 'Delete step';
    delStepBtn.addEventListener('click', async () => {
      const res = await sendBg({ type: 'DELETE_STEP', stepId: step.id });
      if (res?.state) {
        currentState = res.state;
        setDirty(false);
        render();
      }
    });

    header.append(badge, titleInput, delStepBtn);
    card.appendChild(header);

    const list = document.createElement('div');
    list.className = 'action-list';

    if (!step.actions.length) {
      const emptyAct = document.createElement('div');
      emptyAct.className = 'action-row';
      emptyAct.style.color = '#94a3b8';
      emptyAct.textContent = 'No actions in this step yet.';
      list.appendChild(emptyAct);
    }

    for (const act of step.actions) {
      const row = document.createElement('div');
      row.className = 'action-row';
      if (act.id === replayingActionId) row.classList.add('replaying');

      const typeEl = document.createElement('span');
      typeEl.className = `action-type ${act.type}`;
      typeEl.textContent = act.type === 'waitForTimeout' ? 'wait' : act.type;

      const fields = document.createElement('div');
      fields.className = 'action-fields';

      if (act.type === 'goto') {
        fields.appendChild(makeEditableField(act.url, 'URL', (val) => ({ url: val }), act.id));
      } else if (act.type === 'click') {
        fields.appendChild(
          makeEditableField(act.selector, 'Selector', (val) => ({ selector: val }), act.id)
        );
      } else if (act.type === 'fill') {
        fields.appendChild(
          makeEditableField(act.selector, 'Selector', (val) => ({ selector: val }), act.id)
        );
        fields.appendChild(
          makeEditableField(act.value ?? '', 'Value', (val) => ({ value: val }), act.id)
        );
      } else if (act.type === 'press') {
        fields.appendChild(makeEditableField(act.key, 'Key', (val) => ({ key: val }), act.id));
      } else if (act.type === 'waitForTimeout') {
        fields.appendChild(
          makeEditableField(String(act.ms), 'ms', (val) => ({ ms: Number(val) || 1000 }), act.id)
        );
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'btn btn-ghost btn-xs';
      delBtn.textContent = '×';
      delBtn.title = 'Remove action';
      delBtn.addEventListener('click', async () => {
        const res = await sendBg({ type: 'DELETE_ACTION', actionId: act.id });
        if (res?.state) {
          currentState = res.state;
          setDirty(false);
          render();
        }
      });

      row.append(typeEl, fields, delBtn);
      list.appendChild(row);
    }

    card.appendChild(list);
    timeline.appendChild(card);
  });
}

function makeEditableField(value, placeholder, buildPatch, actionId) {
  const input = document.createElement('input');
  input.className = 'action-input';
  input.value = value;
  input.placeholder = placeholder;
  input.addEventListener('change', async () => {
    const res = await sendBg({
      type: 'UPDATE_ACTION',
      actionId,
      ...buildPatch(input.value)
    });
    if (res?.state) {
      currentState = res.state;
      setDirty(false);
      renderCodeFromSteps(currentState.steps);
    }
  });
  return input;
}

function getCurrentLinePrefix() {
  const pos = codeEditor.selectionStart;
  const before = codeEditor.value.slice(0, pos);
  const lineStart = before.lastIndexOf('\n') + 1;
  return before.slice(lineStart);
}

function openAutocomplete(forceAll = false) {
  const prefix = getCurrentLinePrefix().trimStart();
  const tokenMatch = prefix.match(/([a-zA-Z_.]+)$/);
  const token = tokenMatch ? tokenMatch[1].toLowerCase() : '';
  const pool = activeFormat === 'js' ? JS_SNIPPETS : WPT_SNIPPETS;

  acMatches = forceAll
    ? pool
    : pool.filter(
        (s) => token && (s.label.toLowerCase().includes(token) || s.insert.toLowerCase().includes(token))
      );

  if (!acMatches.length) {
    closeAutocomplete();
    return;
  }

  acSelectedIdx = 0;
  renderAutocomplete(token);
}

function closeAutocomplete() {
  acMatches = [];
  acMenu.classList.add('hidden');
  acMenu.innerHTML = '';
}

function renderAutocomplete(token = '') {
  acMenu.innerHTML = '';
  acMatches.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = `ac-item${idx === acSelectedIdx ? ' selected' : ''}`;
    const lbl = document.createElement('span');
    lbl.textContent = item.label;
    const doc = document.createElement('span');
    doc.className = 'ac-doc';
    doc.textContent = item.doc;
    row.append(lbl, doc);
    row.addEventListener('mousedown', (e) => {
      e.preventDefault();
      applyAutocomplete(item, token);
    });
    acMenu.appendChild(row);
  });
  acMenu.classList.remove('hidden');
}

function applyAutocomplete(item, tokenOverride) {
  const pos = codeEditor.selectionStart;
  const val = codeEditor.value;
  const before = val.slice(0, pos);
  const after = val.slice(codeEditor.selectionEnd);
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineText = before.slice(lineStart);
  const indent = lineText.match(/^\s*/)[0];
  const token =
    tokenOverride !== undefined
      ? tokenOverride
      : (lineText.trimStart().match(/([a-zA-Z_.]+)$/)?.[1] || '');

  const replaceStart = token ? pos - token.length : pos;
  const insertText = item.insert.replace(/\n/g, `\n${indent}`);
  codeEditor.value = val.slice(0, replaceStart) + insertText + after;
  const newPos = replaceStart + insertText.length;
  codeEditor.setSelectionRange(newPos, newPos);
  closeAutocomplete();
  setDirty(true);
  updateGutterAndLint();
  updateCursorReadout();
}

codeEditor.addEventListener('scroll', () => {
  ideGutter.scrollTop = codeEditor.scrollTop;
});

codeEditor.addEventListener('input', () => {
  setDirty(true);
  updateGutterAndLint();
  updateCursorReadout();
  const prefix = getCurrentLinePrefix().trimStart();
  if (prefix.endsWith('page.') || (prefix.length >= 2 && /^[a-zA-Z.]+$/.test(prefix))) {
    openAutocomplete(false);
  } else {
    closeAutocomplete();
  }
});

codeEditor.addEventListener('click', updateCursorReadout);
codeEditor.addEventListener('keyup', (e) => {
  if (!['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(e.key)) {
    updateCursorReadout();
  }
});

codeEditor.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
    e.preventDefault();
    openAutocomplete(true);
    return;
  }

  if (acMatches.length) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      acSelectedIdx = (acSelectedIdx + 1) % acMatches.length;
      renderAutocomplete();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      acSelectedIdx = (acSelectedIdx - 1 + acMatches.length) % acMatches.length;
      renderAutocomplete();
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      applyAutocomplete(acMatches[acSelectedIdx]);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAutocomplete();
      return;
    }
  }

  if (e.key === 'Tab') {
    e.preventDefault();
    const start = codeEditor.selectionStart;
    const end = codeEditor.selectionEnd;
    codeEditor.value = codeEditor.value.slice(0, start) + '  ' + codeEditor.value.slice(end);
    codeEditor.setSelectionRange(start + 2, start + 2);
    setDirty(true);
    updateGutterAndLint();
    updateCursorReadout();
    return;
  }

  if (e.key === 'Enter') {
    const start = codeEditor.selectionStart;
    const before = codeEditor.value.slice(0, start);
    const lineStart = before.lastIndexOf('\n') + 1;
    const line = before.slice(lineStart);
    const indent = line.match(/^\s*/)[0];
    const extra = line.trimEnd().endsWith('{') ? '  ' : '';
    if (indent || extra) {
      e.preventDefault();
      const insert = `\n${indent}${extra}`;
      codeEditor.value = before + insert + codeEditor.value.slice(codeEditor.selectionEnd);
      const pos = start + insert.length;
      codeEditor.setSelectionRange(pos, pos);
      setDirty(true);
      updateGutterAndLint();
      updateCursorReadout();
    }
  }
});

document.querySelectorAll('.view-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.view-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    document.body.className = `view-${btn.dataset.view}`;
  });
});

syncBtn.addEventListener('click', () => {
  setDirty(false);
  renderCodeFromSteps(currentState.steps);
  showBanner('Editor synced with recorded steps.');
});

recordBtn.addEventListener('click', async () => {
  const append = currentState.steps.length > 0;
  const res = await sendBg({ type: 'START_RECORDING', append });
  if (!res?.ok) {
    showBanner(res?.error || 'Could not start recording on this tab.', true);
    return;
  }
  currentState = res.state;
  setDirty(false);
  render();
});

pauseBtn.addEventListener('click', async () => {
  const type = currentState.status === 'recording' ? 'PAUSE_RECORDING' : 'RESUME_RECORDING';
  const res = await sendBg({ type });
  if (res?.state) {
    currentState = res.state;
    render();
  }
});

stopBtn.addEventListener('click', async () => {
  const res = await sendBg({ type: 'STOP_RECORDING' });
  if (res?.state) {
    currentState = res.state;
    render();
  }
});

clearBtn.addEventListener('click', async () => {
  const res = await sendBg({ type: 'CLEAR_RECORDING' });
  if (res?.state) {
    currentState = res.state;
    setDirty(false);
    render();
  }
});

addStepBtn.addEventListener('click', async () => {
  const name = newStepName.value.trim();
  newStepName.value = '';
  const res = await sendBg({ type: 'ADD_STEP', name });
  if (res?.state) {
    currentState = res.state;
    setDirty(false);
    render();
  }
});

addWaitBtn.addEventListener('click', async () => {
  const res = await sendBg({ type: 'ADD_WAIT_ACTION', ms: 1000 });
  if (res?.state) {
    currentState = res.state;
    setDirty(false);
    render();
  }
});

replayBtn.addEventListener('click', async () => {
  if (currentState.status === 'recording') {
    await sendBg({ type: 'STOP_RECORDING' });
  }

  let stepsToRun = currentState.steps;
  if (isEditorDirty || !stepsToRun.length) {
    const parsed = parseScriptToSteps(codeEditor.value, activeFormat);
    if (parsed.errors.length) {
      showBanner(`Fix script error first: ${parsed.errors[0]}`, true);
      return;
    }
    stepsToRun = parsed.steps;
  }

  if (!stepsToRun.some((s) => s.actions.length > 0)) {
    showBanner('Nothing to replay yet.', true);
    return;
  }

  replayBtn.disabled = true;
  showBanner(isEditorDirty ? 'Replaying edited script in active tab...' : 'Replaying script in active tab...');
  try {
    for (const step of stepsToRun) {
      for (const act of step.actions) {
        replayingActionId = act.id;
        renderTimeline(currentState.steps);
        const res = await sendBg({ type: 'REPLAY_ACTION', action: act });
        if (!res?.ok) {
          showBanner(`Replay failed: ${res?.error || 'Unknown error'}`, true);
          replayingActionId = null;
          render();
          return;
        }
        await new Promise((r) => setTimeout(r, 350));
      }
    }
    showBanner('Replay finished cleanly.');
  } finally {
    replayingActionId = null;
    replayBtn.disabled = false;
    render();
  }
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    setActiveFormat(tab.dataset.format);
    setDirty(false);
    renderCodeFromSteps(currentState.steps);
  });
});

settingsToggleBtn.addEventListener('click', () => {
  settingsPanel.classList.toggle('hidden');
});

settingDefaultFormat.addEventListener('change', async () => {
  const fmt = settingDefaultFormat.value;
  setActiveFormat(fmt);
  setDirty(false);
  await saveSettingsPatch({ defaultFormat: fmt });
});

settingSelectorMode.addEventListener('change', () => {
  saveSettingsPatch({ selectorMode: settingSelectorMode.value });
});

settingCustomAttr.addEventListener('change', () => {
  saveSettingsPatch({ customTestAttr: settingCustomAttr.value.trim() || 'data-testid' });
});

settingCaptureKeys.addEventListener('change', () => {
  saveSettingsPatch({ captureKeys: settingCaptureKeys.checked });
});

settingWptWait.addEventListener('change', () => {
  saveSettingsPatch({ wptClickAndWait: settingWptWait.checked });
});

copyCodeBtn.addEventListener('click', async () => {
  await navigator.clipboard.writeText(codeEditor.value);
  showBanner(`Copied ${activeFormat.toUpperCase()} script to clipboard.`);
});

copyCliBtn.addEventListener('click', async () => {
  const cmd =
    activeFormat === 'pw'
      ? 'npx playwright test flow.spec.ts'
      : `lightbeam run ${activeFormat === 'js' ? 'flow.js' : 'flow.wpt'} --repeat-view --json report.json --html report.html`;
  await navigator.clipboard.writeText(cmd);
  showBanner('Copied CLI command.');
});

downloadBtn.addEventListener('click', () => {
  const code = codeEditor.value;
  const filename =
    activeFormat === 'pw' ? 'flow.spec.ts' : activeFormat === 'js' ? 'flow.js' : 'flow.wpt';
  const blob = new Blob([code], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.lb_recorder_state?.newValue) {
    currentState = changes.lb_recorder_state.newValue;
    setDirty(false);
    render();
  }
});

(async () => {
  const res = await sendBg({ type: 'GET_STATE' });
  if (res?.state) {
    currentState = res.state;
  }
  if (res?.settings) {
    currentSettings = { ...currentSettings, ...res.settings };
    setActiveFormat(currentSettings.defaultFormat || 'js');
  }
  applySettingsToUI();
  render();
})();
