const sessionKey = 'object6-session';
let token = null;

try { token = sessionStorage.getItem(sessionKey); } catch { /* Storage can be disabled. */ }

export function getNetworkSession() {
  return token;
}

export function saveNetworkSession(value) {
  token = value;
  try {
    if (token) sessionStorage.setItem(sessionKey, token);
    else sessionStorage.removeItem(sessionKey);
  } catch { /* The session still works in memory. */ }
}
