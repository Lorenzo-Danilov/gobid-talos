"use strict";

(function (root) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="#FEC426" role="img" aria-label="Gobid AI"><path d="M27.56 5.51l-3.27 3.27c-1.88 1.88-1.88 4.91 0 6.77l13.16 13.16c1.88 1.88 1.88 4.91 0 6.77l-13.16 13.16c-1.88 1.88-1.88 4.91 0 6.77l3.27 3.27c1.88 1.88 4.91 1.88 6.77 0l23.19-23.19c1.88-1.88 1.88-4.91 0-6.77l-23.19-23.19C32.47 3.63 29.44 3.63 27.56 5.51z"/><path d="M15.72 19.69Q19.02 28.79 28.12 32.09Q19.02 35.39 15.72 44.49Q12.42 35.39 3.32 32.09Q12.42 28.79 15.72 19.69z" stroke="#FEC426" stroke-width="2.6" stroke-linejoin="round"/></svg>';
  const api = { svg };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GobidLogo = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
