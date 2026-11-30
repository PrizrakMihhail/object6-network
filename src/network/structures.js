import { requestData } from '../shared/supabase-api.js';

const nodes = new Map(
  Array.from(document.querySelectorAll('[data-structure-slug]'), node => [node.dataset.structureSlug, node])
);

const fields = 'slug,name,status,condition,description';
const fetchStructures = select => requestData('object6_structures', {
  query: { select },
  timeout: 5000
});

async function loadStructures() {
  const current = ++loadVersion;
  let response = await fetchStructures(fields + ',manual_override');
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    response = await fetchStructures(fields);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const structures = await response.json();
  if (current !== loadVersion) return;
  for (const structure of structures) {
    const node = nodes.get(structure.slug);
    if (!node || !['ok', 'warn', 'critical'].includes(structure.condition)) continue;
    node.querySelector('.routing-name').textContent = structure.name;
    if (structure.slug === 'electric-power') {
      node.dataset.manualOverride = String(structure.manual_override === true);
      node.dispatchEvent(new CustomEvent('reactor-map-status', {
        detail: structure.manual_override === true ? structure : null
      }));
      continue;
    }
    node.querySelector('.routing-status').textContent = structure.status;
    node.dataset.condition = structure.condition;

    let description = node.querySelector('.routing-description');
    if (structure.description && !description) {
      description = document.createElement('span');
      description.className = 'routing-description';
      node.append(description);
    }
    if (description) {
      description.textContent = structure.description || '';
      description.hidden = !structure.description;
    }
  }
}

let loadVersion = 0;
if (nodes.size) {
  let loading = false;
  async function refresh(force = false) {
    if (loading && !force) return;
    loading = true;
    const current = loadVersion + 1;
    try {
      await loadStructures();
    } catch (error) {
      if (error.message !== 'service_unavailable') console.warn('Supabase routing data unavailable:', error.message);
    } finally {
      if (current === loadVersion) loading = false;
    }
  }
  refresh();
  document.addEventListener('structures-changed', () => refresh(true));
  window.addEventListener('network-tab-change', event => { if (event.detail === 'rnd') refresh(); });
  window.addEventListener('focus', () => refresh());
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
}
