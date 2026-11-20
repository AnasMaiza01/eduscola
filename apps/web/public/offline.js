// The offline page's only behaviour (a file, not an inline script: the site's
// Content-Security-Policy allows scripts from 'self' only).
document.getElementById('retry').addEventListener('click', function () { location.reload(); });
window.addEventListener('online', function () { location.reload(); });
