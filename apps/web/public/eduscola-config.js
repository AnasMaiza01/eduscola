/* Runtime API endpoint. An empty gatewayUrl keeps the build-time VITE_GATEWAY_URL.
   A local installation sets an absolute URL, or "same-origin" when the page and
   the API share a host. This file is loaded before the application module. */
window.__EDUSCOLA_CONFIG__ = window.__EDUSCOLA_CONFIG__ || { gatewayUrl: '' };
