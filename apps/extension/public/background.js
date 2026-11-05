// No media, timers or catalogue work belongs to this suspendable worker.
// Providers often reject browser User-Agents. This only changes requests made by
// this extension, never traffic from other pages, and still requires host access.
const baseRule = {
  id: 1,
  priority: 1,
  action: {
    type: 'modifyHeaders',
    requestHeaders: [{ header: 'user-agent', operation: 'set', value: 'Lavf/61.7.100' }],
  },
  condition: {
    initiatorDomains: [chrome.runtime.id],
    regexFilter: '^https?://',
    resourceTypes: ['xmlhttprequest', 'media'],
  },
};
async function prepareNetwork(sender, message) {
  const rules = [baseRule],
    removeRuleIds = [1];
  if (sender.tab?.id !== undefined) {
    const id = 1000 + sender.tab.id;
    removeRuleIds.push(id);
    const headers = [];
    if (
      typeof message.userAgent === 'string' &&
      message.userAgent &&
      !/[\r\n]/.test(message.userAgent)
    )
      headers.push({
        header: 'user-agent',
        operation: 'set',
        value: message.userAgent.slice(0, 1000),
      });
    if (
      typeof message.referer === 'string' &&
      /^https?:\/\//i.test(message.referer) &&
      !/[\r\n]/.test(message.referer)
    )
      headers.push({ header: 'referer', operation: 'set', value: message.referer.slice(0, 8000) });
    if (headers.length)
      rules.push({
        id,
        priority: 2,
        action: { type: 'modifyHeaders', requestHeaders: headers },
        condition: {
          initiatorDomains: [chrome.runtime.id],
          tabIds: [sender.tab.id],
          regexFilter: '^https?://',
          resourceTypes: ['xmlhttprequest', 'media'],
        },
      });
  }
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules: rules });
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'localcast-prepare-network') return;
  prepareNetwork(sender, message)
    .then(() => reply({ ok: true }))
    .catch(() =>
      reply({
        error:
          'No se pudo preparar el acceso a las fuentes. Recarga la extensión desde chrome://extensions.',
      }),
    );
  return true;
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.declarativeNetRequest
    .updateSessionRules({ removeRuleIds: [1000 + tabId] })
    .catch(() => {});
});
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('index.html');
  const tabs = await chrome.tabs.query({ url });
  if (tabs[0]?.id) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else await chrome.tabs.create({ url });
});
