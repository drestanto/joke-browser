const express = require('express');
const path = require('path');
const sharp = require('sharp');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

// The replacement script that gets injected into every proxied page.
// __JOKE_BASE_URL__ and __JOKE_MODE__ are substituted server-side.
const INJECT_TEMPLATE = `
(function() {
  const BASE = '__JOKE_BASE_URL__'; // e.g. "https://placecage.com" or "/trollface.png"
  const MODE = '__JOKE_MODE__';     // "dynamic" (supports {w}/{h}) or "static"

  function getJokeUrl(w, h) {
    if (MODE === 'static') return BASE;
    return BASE.replace('{w}', w || 300).replace('{h}', h || 300);
  }

  function replaceImg(img) {
    if (img.dataset.joked) return;
    img.dataset.joked = '1';
    // Use naturalWidth/offsetWidth, fallback to 300
    const w = img.offsetWidth || img.width || 300;
    const h = img.offsetHeight || img.height || 300;
    img.src = getJokeUrl(w, h);
    img.srcset = '';
    img.style.objectFit = 'cover';
    reportCount();
  }

  function reportCount() {
    try {
      const n = document.querySelectorAll('img[data-joked]').length;
      parent.postMessage({ type: 'joke-count', count: n }, '*');
    } catch (e) {}
  }

  function replaceAll() {
    document.querySelectorAll('img:not([data-joked])').forEach(img => {
      if (img.complete) replaceImg(img);
      else img.onload = () => replaceImg(img);
      setTimeout(() => replaceImg(img), 100);
    });
    document.querySelectorAll('[style]').forEach(el => {
      if (el.style.backgroundImage && el.style.backgroundImage !== 'none')
        el.style.backgroundImage = \`url("\${getJokeUrl(el.offsetWidth, el.offsetHeight)}")\`;
    });
    reportCount();
  }

  replaceAll();
  new MutationObserver(replaceAll).observe(document.documentElement,
    { subtree: true, childList: true, attributes: true, attributeFilter: ['src','srcset','style'] });
  window.addEventListener('load', replaceAll);

  // Intercept form submissions so they flow back through the proxy.
  document.addEventListener('submit', function(e) {
    const form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    e.preventDefault();
    const method = (form.method || 'get').toLowerCase();
    const action = form.action || document.location.href;
    if (method === 'get') {
      const params = new URLSearchParams(new FormData(form));
      try {
        const url = new URL(action, document.baseURI);
        params.forEach((v, k) => url.searchParams.set(k, v));
        parent.postMessage({ type: 'joke-navigate', url: url.href }, '*');
      } catch(err) {}
    } else {
      try {
        const url = new URL(action, document.baseURI);
        parent.postMessage({ type: 'joke-navigate', url: url.href }, '*');
      } catch(err) {}
    }
  }, true);

  // Intercept link clicks so navigation flows back through the proxy.
  document.addEventListener('click', function(e) {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('javascript:') || href.startsWith('#')) return;
    e.preventDefault();
    try {
      const abs = new URL(href, document.baseURI).href;
      parent.postMessage({ type: 'joke-navigate', url: abs }, '*');
    } catch (err) {}
  }, true);
})();
`;

function rewriteUrls(html, baseUrl) {
  const base = new URL(baseUrl);

  const toAbs = (val) => {
    if (!val) return val;
    const v = val.trim();
    if (/^(https?:|data:|mailto:|tel:|javascript:|#)/i.test(v)) return val;
    try {
      return new URL(v, base).href;
    } catch (e) {
      return val;
    }
  };

  // Rewrite href / src / action attributes (single or double quoted).
  html = html.replace(/\b(href|src|action)\s*=\s*("([^"]*)"|'([^']*)')/gi,
    (m, attr, _q, dq, sq) => {
      const val = dq !== undefined ? dq : sq;
      const quote = dq !== undefined ? '"' : "'";
      return `${attr}=${quote}${toAbs(val)}${quote}`;
    });

  return html;
}

function injectBase(html, baseUrl) {
  const tag = `<base href="${baseUrl}">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => m + tag);
  }
  return tag + html;
}

function injectScript(html, baseUrl, mode) {
  const safeBase = String(baseUrl).replace(/<\/script>/gi, '<\\/script>');
  const script = INJECT_TEMPLATE
    .replace('__JOKE_BASE_URL__', safeBase)
    .replace('__JOKE_MODE__', mode === 'static' ? 'static' : 'dynamic');

  const tag = `<script>${script}</script>`;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, tag + '</body>');
  }
  return html + tag;
}

const JOKE_IMAGE = path.join(__dirname, 'public', 'images', 'joke.jpg');

app.get('/api/image', async (req, res) => {
  const w = Math.min(Math.max(parseInt(req.query.w) || 300, 10), 2000);
  const h = Math.min(Math.max(parseInt(req.query.h) || 300, 10), 2000);
  try {
    const buf = await sharp(JOKE_IMAGE).resize(w, h, { fit: 'cover' }).jpeg().toBuffer();
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch (err) {
    res.status(500).send('Image error: ' + err.message);
  }
});

app.get('/api/proxy', async (req, res) => {
  const target = req.query.url;
  const jokeBase = req.query.joke || 'https://placecage.com/{w}/{h}';
  const jokeMode = req.query.mode || 'dynamic';

  if (!target) {
    return res.status(400).send('Missing url parameter');
  }

  let url;
  try {
    url = new URL(target);
    if (!/^https?:$/.test(url.protocol)) throw new Error('bad protocol');
  } catch (e) {
    return res.status(400).send('Invalid url');
  }

  try {
    const upstream = await fetch(url.href, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
    });

    const contentType = upstream.headers.get('content-type') || '';

    // Only mangle HTML. Anything else is passed through untouched.
    if (!contentType.includes('text/html')) {
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.set('Content-Type', contentType || 'application/octet-stream');
      return res.send(buf);
    }

    let html = await upstream.text();
    const finalBase = upstream.url || url.href; // honor redirects
    // Strip CSP meta tags so our injected script isn't blocked.
    html = html.replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');
    html = rewriteUrls(html, finalBase);
    html = injectScript(html, jokeBase, jokeMode);

    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    res
      .status(502)
      .send(
        `<html><body style="font-family:sans-serif;padding:2rem">` +
          `<h2>Proxy error</h2><p>Could not load <code>${url.href}</code></p>` +
          `<pre>${String(err.message || err)}</pre></body></html>`
      );
  }
});

app.listen(PORT, () => {
  console.log(`Joke Browser running at http://localhost:${PORT}`);
});
