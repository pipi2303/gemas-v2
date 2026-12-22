// Capture the tenant at page load so navigation in a different tab cannot
// redirect requests made by this page.
export const tenantPath = typeof location === 'undefined' ? '' :
  location.pathname.match(/^\/g\/[a-z][a-z0-9-]{0,30}[a-z0-9](?=\/|$)/)?.[0] || '';
export const storagePrefix = tenantPath ? tenantPath + ':' : '';

export function tenantFetch(url: string, init?: RequestInit) {
  return fetch(url.startsWith('/api/') ? tenantPath + url : url, init);
}
