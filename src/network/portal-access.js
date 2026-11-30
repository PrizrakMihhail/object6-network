import { getNetworkSession } from '../shared/network-session.js';
import { requestData } from '../shared/supabase-api.js';

export async function portalRpc(name, params, token = getNetworkSession(), timeout = 10000) {
  const response = await requestData(`rpc/object6_${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, p_token: token }),
    timeout
  });
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) throw new Error(result?.message || 'service_unavailable');
  return result;
}

export async function portalRoles() {
  const token = getNetworkSession();
  if (!token) return [];
  const profile = await portalRpc('profile', {}, token);
  if (getNetworkSession() !== token) return [];
  return (profile.roles || []).map(role => role.trim().toUpperCase());
}

export function portalElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}
