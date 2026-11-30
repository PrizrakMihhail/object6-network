const tabs = [...document.querySelectorAll('[data-network-tab]')];
const sidebar = document.getElementById('networkNavigation');
const overview = document.getElementById('networkContent');

function renderTab() {
  const selected = tabs.find(tab => tab.hash === location.hash);
  overview.hidden = Boolean(selected);
  sidebar.classList.toggle('showing-network-tab', Boolean(selected));
  for (const tab of tabs) {
    const current = tab === selected;
    document.getElementById(tab.dataset.networkTab).hidden = !current;
    if (current) tab.setAttribute('aria-current', 'location');
    else tab.removeAttribute('aria-current');
  }
  if (selected) window.dispatchEvent(new CustomEvent('network-tab-change', { detail: selected.dataset.networkTab }));
}

for (const tab of tabs) {
  tab.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== tab.hash) history.pushState(null, '', tab.hash);
    renderTab();
    window.scrollTo(0, 0);
    document.getElementById(tab.dataset.networkTab + 'Heading').focus({ preventScroll: true });
  });
}

sidebar.addEventListener('click', event => {
  if (!overview.hidden || !event.target.closest('[data-view], [data-node]')) return;
  history.pushState(null, '', location.pathname + location.search);
  renderTab();
}, { capture: true });
window.addEventListener('hashchange', renderTab);
renderTab();
