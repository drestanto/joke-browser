(function () {
  // Joke presets. dynamic = supports {w}/{h}, static = single bundled file.
  const PRESETS = {
    cage:     { base: 'https://placecage.com/{w}/{h}',                   mode: 'dynamic' },
    cat:      { base: 'https://cataas.com/cat?width={w}&height={h}',     mode: 'dynamic' },
    shiba:    { base: 'https://placedog.net/{w}/{h}',                    mode: 'dynamic' },
    travolta: { base: '/travolta.gif',                                  mode: 'static'  },
    troll:    { base: '/trollface.png',                                 mode: 'static'  },
  };

  const $ = (id) => document.getElementById(id);
  const frame = $('frame');
  const address = $('address');
  const welcome = $('welcome');
  const status = $('status');
  const jokeCount = $('jokeCount');

  // Navigation history.
  const history = [];
  let index = -1; // points at the current entry in `history`

  function currentPreset() {
    return PRESETS[$('preset').value] || PRESETS.cage;
  }

  function proxyUrl(target) {
    const p = currentPreset();
    const params = new URLSearchParams({
      url: target,
      joke: p.base,
      mode: p.mode,
    });
    return '/api/proxy?' + params.toString();
  }

  function normalize(input) {
    let u = input.trim();
    if (!u) return null;
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }

  function updateNavButtons() {
    $('back').disabled = index <= 0;
    $('forward').disabled = index >= history.length - 1;
  }

  // Load a URL through the proxy. `pushHistory` false when going back/forward.
  function navigate(target, pushHistory = true) {
    const url = normalize(target);
    if (!url) return;

    if (pushHistory) {
      // Drop any forward entries, then push.
      history.splice(index + 1);
      history.push(url);
      index = history.length - 1;
    }

    address.value = url;
    welcome.style.display = 'none';
    status.textContent = 'Memuat ' + url + ' …';
    jokeCount.textContent = '0 gambar ke-replace di halaman ini';
    frame.src = proxyUrl(url);
    updateNavButtons();
  }

  // --- Events ---

  $('addressForm').addEventListener('submit', (e) => {
    e.preventDefault();
    navigate(address.value);
  });

  $('go').addEventListener('click', () => navigate(address.value));

  $('back').addEventListener('click', () => {
    if (index > 0) { index--; navigate(history[index], false); }
  });

  $('forward').addEventListener('click', () => {
    if (index < history.length - 1) { index++; navigate(history[index], false); }
  });

  $('refresh').addEventListener('click', () => {
    if (index >= 0) navigate(history[index], false);
  });

  // Re-load current page when the joke preset changes.
  $('preset').addEventListener('change', () => {
    if (index >= 0) navigate(history[index], false);
  });

  // Example shortcut buttons on the welcome screen.
  document.querySelectorAll('.example').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.url));
  });

  frame.addEventListener('load', () => {
    if (frame.src && frame.src !== 'about:blank') {
      status.textContent = 'Selesai.';
    }
  });

  // Messages from the injected script inside the iframe.
  window.addEventListener('message', (e) => {
    const data = e.data || {};
    if (data.type === 'joke-count') {
      jokeCount.textContent =
        data.count + ' gambar ke-replace di halaman ini';
    } else if (data.type === 'joke-navigate' && data.url) {
      navigate(data.url);
    }
  });

  updateNavButtons();
})();
