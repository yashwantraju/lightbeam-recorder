const STATE_KEY = 'lb_recorder_state';
const SETTINGS_KEY = 'lb_recorder_settings';

const DEFAULT_STATE = {
  status: 'idle', // 'idle' | 'recording' | 'paused'
  activeTabId: null,
  lastClickAt: 0,
  steps: []
};

const DEFAULT_SETTINGS = {
  defaultFormat: 'js',
  selectorMode: 'auto',
  customTestAttr: 'data-testid',
  captureKeys: true,
  wptClickAndWait: true
};

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function getState() {
  const data = await chrome.storage.local.get(STATE_KEY);
  return { ...DEFAULT_STATE, ...(data[STATE_KEY] || {}) };
}

async function getSettings() {
  const data = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(data[SETTINGS_KEY] || {}) };
}

async function setState(state) {
  await chrome.storage.local.set({ [STATE_KEY]: state });
  await updateBadge(state.status);
  return state;
}

async function updateBadge(status) {
  if (status === 'recording') {
    await chrome.action.setBadgeText({ text: 'REC' });
    await chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
  } else if (status === 'paused') {
    await chrome.action.setBadgeText({ text: 'PAU' });
    await chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
  } else {
    await chrome.action.setBadgeText({ text: '' });
  }
}

async function injectRecorder(tabId, active) {
  if (!tabId) return;
  try {
    const settings = await getSettings();
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content.js']
    });
    await chrome.tabs.sendMessage(tabId, {
      type: 'SET_RECORDING_ACTIVE',
      active,
      settings
    });
  } catch {
    // Ignore restricted pages (chrome://, edge://, Chrome Web Store)
  }
}

function appendActionToState(state, action) {
  if (!state.steps.length) {
    state.steps.push({
      id: makeId(),
      name: 'Landing Page',
      actions: []
    });
  }
  const currentStep = state.steps[state.steps.length - 1];
  const prev = currentStep.actions[currentStep.actions.length - 1];

  // Coalesce consecutive fills on the same selector
  if (
    action.type === 'fill' &&
    prev &&
    prev.type === 'fill' &&
    prev.selector === action.selector
  ) {
    prev.value = action.value;
    return state;
  }

  // Avoid duplicate consecutive goto to the exact same URL
  if (action.type === 'goto' && prev && prev.type === 'goto' && prev.url === action.url) {
    return state;
  }

  // Deduplicate accidental rapid double-fires on the exact same click selector
  if (
    action.type === 'click' &&
    prev &&
    prev.type === 'click' &&
    prev.selector === action.selector &&
    Date.now() - (state.lastClickAt || 0) < 300
  ) {
    return state;
  }

  currentStep.actions.push({ id: makeId(), ...action });
  if (action.type === 'click') {
    state.lastClickAt = Date.now();
  }
  return state;
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const state = await getState();
  await updateBadge(state.status);
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const state = await getState();
  await updateBadge(state.status);
});

chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  const state = await getState();
  if (state.status !== 'recording' || details.tabId !== state.activeTabId) return;
  if (!details.url || details.url.startsWith('chrome://') || details.url.startsWith('about:')) {
    return;
  }

  const manualNav = ['typed', 'auto_bookmark', 'generated'].includes(details.transitionType);
  const clickedRecently = Date.now() - (state.lastClickAt || 0) < 1800;

  if (manualNav || !clickedRecently) {
    appendActionToState(state, { type: 'goto', url: details.url });
    await setState(state);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== 'complete') return;
  const state = await getState();
  if (state.status === 'recording' && tabId === state.activeTabId) {
    await injectRecorder(tabId, true);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    const state = await getState();

    switch (msg.type) {
      case 'GET_STATE': {
        const settings = await getSettings();
        sendResponse({ ok: true, state, settings });
        return;
      }

      case 'SAVE_SETTINGS': {
        const nextSettings = { ...(await getSettings()), ...(msg.settings || {}) };
        await chrome.storage.local.set({ [SETTINGS_KEY]: nextSettings });
        if (state.activeTabId) {
          await injectRecorder(state.activeTabId, state.status === 'recording');
        }
        sendResponse({ ok: true, settings: nextSettings });
        return;
      }

      case 'START_RECORDING': {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id) {
          sendResponse({ ok: false, error: 'No active tab found.' });
          return;
        }
        const next = {
          status: 'recording',
          activeTabId: tab.id,
          lastClickAt: 0,
          steps: msg.append && state.steps.length ? state.steps : []
        };
        if (tab.url && !tab.url.startsWith('chrome://')) {
          appendActionToState(next, { type: 'goto', url: tab.url });
        }
        await setState(next);
        await injectRecorder(tab.id, true);
        sendResponse({ ok: true, state: next });
        return;
      }

      case 'PAUSE_RECORDING': {
        state.status = 'paused';
        await setState(state);
        await injectRecorder(state.activeTabId, false);
        sendResponse({ ok: true, state });
        return;
      }

      case 'RESUME_RECORDING': {
        state.status = 'recording';
        await setState(state);
        await injectRecorder(state.activeTabId, true);
        sendResponse({ ok: true, state });
        return;
      }

      case 'STOP_RECORDING': {
        state.status = 'idle';
        await setState(state);
        await injectRecorder(state.activeTabId, false);
        sendResponse({ ok: true, state });
        return;
      }

      case 'CLEAR_RECORDING': {
        const cleared = {
          status: 'idle',
          activeTabId: state.activeTabId,
          lastClickAt: 0,
          steps: []
        };
        await setState(cleared);
        await injectRecorder(state.activeTabId, false);
        sendResponse({ ok: true, state: cleared });
        return;
      }

      case 'ADD_STEP': {
        const stepNumber = state.steps.length + 1;
        state.steps.push({
          id: makeId(),
          name: (msg.name || '').trim() || `Step ${stepNumber}`,
          actions: []
        });
        await setState(state);
        sendResponse({ ok: true, state });
        return;
      }

      case 'RENAME_STEP': {
        const step = state.steps.find((s) => s.id === msg.stepId);
        if (step && msg.name && msg.name.trim()) {
          step.name = msg.name.trim();
          await setState(state);
        }
        sendResponse({ ok: true, state });
        return;
      }

      case 'DELETE_STEP': {
        state.steps = state.steps.filter((s) => s.id !== msg.stepId);
        await setState(state);
        sendResponse({ ok: true, state });
        return;
      }

      case 'ADD_WAIT_ACTION': {
        appendActionToState(state, {
          type: 'waitForTimeout',
          ms: Number(msg.ms) || 1000
        });
        await setState(state);
        sendResponse({ ok: true, state });
        return;
      }

      case 'RECORD_ACTION': {
        if (state.status !== 'recording') {
          sendResponse({ ok: false });
          return;
        }
        appendActionToState(state, msg.action);
        await setState(state);
        sendResponse({ ok: true, state });
        return;
      }

      case 'UPDATE_ACTION': {
        for (const step of state.steps) {
          const act = step.actions.find((a) => a.id === msg.actionId);
          if (act) {
            if (typeof msg.selector === 'string') act.selector = msg.selector;
            if (typeof msg.value === 'string') act.value = msg.value;
            if (typeof msg.url === 'string') act.url = msg.url;
            if (typeof msg.key === 'string') act.key = msg.key;
            if (typeof msg.ms === 'number') act.ms = msg.ms;
            break;
          }
        }
        await setState(state);
        sendResponse({ ok: true, state });
        return;
      }

      case 'DELETE_ACTION': {
        for (const step of state.steps) {
          step.actions = step.actions.filter((a) => a.id !== msg.actionId);
        }
        await setState(state);
        sendResponse({ ok: true, state });
        return;
      }

      case 'REPLAY_ACTION': {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id) {
          sendResponse({ ok: false, error: 'No active tab to replay.' });
          return;
        }
        if (msg.action.type === 'goto') {
          await chrome.tabs.update(tab.id, { url: msg.action.url });
          await waitForTabComplete(tab.id);
          await injectRecorder(tab.id, false);
          sendResponse({ ok: true });
          return;
        }
        await injectRecorder(tab.id, false);
        const res = await chrome.tabs.sendMessage(tab.id, {
          type: 'EXEC_REPLAY_ACTION',
          action: msg.action
        });
        sendResponse(res || { ok: true });
        return;
      }

      default:
        sendResponse({ ok: false, error: `Unknown message: ${msg.type}` });
    }
  })();
  return true;
});

function waitForTabComplete(tabId) {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, 15000);

    function listener(updatedId, info) {
      if (updatedId === tabId && info.status === 'complete') {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}
