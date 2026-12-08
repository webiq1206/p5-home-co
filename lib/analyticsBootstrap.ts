/** Gate vendor loading by the actual browser host, including production builds used in QA. */
export function googleTagBootstrap(options: {
  hostname: string;
  measurementId: string;
  adsId: string;
  phoneConversionLabel?: string;
  phoneNumber?: string;
  callClickLabel?: string;
  textClickLabel?: string;
}): string {
  const config = JSON.stringify(options).replace(/</g, '\\u003c');
  return `(function initializeP5Tags() {
  var config = ${config};
  var host = window.location.hostname.toLowerCase();
  if (host !== config.hostname && host !== 'www.' + config.hostname) return;
  if (automated() || privatePath(window.location.pathname || '/')) return;
  function disabled() {
    try { return sessionStorage.getItem('p5_analytics_disabled') === '1'; } catch (e) { return false; }
  }
  if (disabled() && !window.addEventListener) return;
  if (window.__p5RefreshCampaign) { window.__p5RefreshCampaign(); return; }
  if (disabled()) {
    if (!window.__p5WaitingForChoice) {
      window.__p5WaitingForChoice = true;
      window.addEventListener('p5:optional-tracking-consent', function onChoice(event) {
        if (!event.detail?.allowed || disabled()) return;
        window.removeEventListener('p5:optional-tracking-consent', onChoice);
        window.__p5WaitingForChoice = false;
        initializeP5Tags();
      });
    }
    return;
  }
  var denied = { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  var granted = { analytics_storage: 'granted', ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' };
  window.dataLayer = window.dataLayer || [];
  var previousTag = window.gtag || function () { window.dataLayer.push(arguments); };
  window.gtag = function () {
    if (arguments[0] === 'event' && !eligible()) return;
    return previousTag.apply(window, arguments);
  };
  // Consent Mode defaults are queued before any tag configuration or vendor request.
  window.gtag('consent', 'default', denied);
  function gpc() { return navigator.globalPrivacyControl === true; }
  function automated() { return navigator.webdriver === true; }
  function storedChoice() {
    var stored = null;
    try { stored = window.localStorage.getItem('p5_optional_tracking_v1'); } catch (e) {}
    if (stored === 'v1.1') return true;
    if (stored === 'v1.0') return false;
    try {
      var match = document.cookie.match(/(?:^|;\\s*)p5_optional_tracking=([^;]+)/);
      if (match && decodeURIComponent(match[1]) === 'v1.1') return true;
      if (match && decodeURIComponent(match[1]) === 'v1.0') return false;
    } catch (e) {}
    try { if (window.sessionStorage.getItem('p5_analytics_disabled') === '1') return false; } catch (e) {}
    return false;
  }
  function privatePath(path) {
    return ['/admin', '/portal', '/scopes', '/api', '/estimate/qa-saved', '/estimator/e'].some(function (prefix) {
      return path === prefix || path.indexOf(prefix + '/') === 0;
    });
  }
  function eligible() {
    var path = window.location.pathname || '/';
    return !disabled() && storedChoice() && !gpc() && !automated() && !privatePath(path);
  }
  function safeLocation() {
    return window.location.origin + (window.location.pathname || '/');
  }
  function setSafePageContext() {
    try {
      var referrer = '';
      if (document.referrer) {
        var parsed = new URL(document.referrer);
        if (/^https?:$/.test(parsed.protocol)) referrer = parsed.origin;
      }
      window.gtag('set', { page_location: safeLocation(), page_referrer: referrer });
    } catch (e) {
      window.gtag('set', { page_location: safeLocation(), page_referrer: '' });
    }
  }
  function sanitizePublicQuery() {
    try {
      var current = new URL(window.location.href);
      var allowed = ['brand', 'project', 'trade', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
      var cleaned = new URLSearchParams();
      for (var i = 0; i < allowed.length; i++) {
        var key = allowed[i];
        var value = current.searchParams.get(key);
        if (value && value.length <= 300 && /^[A-Za-z0-9._~:-]+$/.test(value)) cleaned.set(key, value);
      }
      var next = current.pathname + (cleaned.toString() ? '?' + cleaned.toString() : '') + current.hash;
      if (next !== current.pathname + current.search + current.hash) history.replaceState(history.state, '', next);
    } catch (e) {}
  }
  var configured = false;
  var clickBound = false;
  function loadTags() {
    if (!eligible()) return;
    sanitizePublicQuery();
    window.gtag('consent', 'update', granted);
    setSafePageContext();
    if (!configured) {
      window.gtag('js', new Date());
      window.gtag('config', config.measurementId, { send_page_view: false });
      window.gtag('config', config.adsId, { send_page_view: false });
      if (config.phoneConversionLabel && config.phoneNumber) {
        window.gtag('config', config.adsId + '/' + config.phoneConversionLabel, { phone_conversion_number: config.phoneNumber });
      }
      configured = true;
    }
    if (!clickBound && config.callClickLabel && config.textClickLabel && typeof document.addEventListener === 'function') {
      clickBound = true;
      document.addEventListener('click', function (event) {
        if (!eligible()) return;
        var node = event.target;
        while (node && node !== document) {
          if (typeof node.getAttribute === 'function') {
            var href = String(node.getAttribute('href') || '');
            var head = href.slice(0, 4).toLowerCase();
            var label = head === 'tel:' ? config.callClickLabel : head === 'sms:' ? config.textClickLabel : '';
            if (label) {
              try {
                setSafePageContext();
                window.gtag('event', 'conversion', { send_to: config.adsId + '/' + label });
                window.gtag('event', 'contact_click', { method: head === 'tel:' ? 'phone' : 'sms' });
              } catch (err) {}
              return;
            }
          }
          node = node.parentNode;
        }
      });
    }
    if (!window.__p5TrackingScriptLoaded) {
      window.__p5TrackingScriptLoaded = true;
      var script = document.createElement('script');
      script.id = 'p5-google-tag';
      script.async = true;
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(config.measurementId);
      document.head.appendChild(script);
    }
    try { if (!sessionStorage.getItem('p5_entry_path')) sessionStorage.setItem('p5_entry_path', window.location.pathname); } catch (e) {}
    // Retain only allowlisted campaign values, and only after the affirmative choice.
    try {
      var query = new URLSearchParams(window.location.search || '');
      var allowed = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
      var touch = { landing_page: window.location.pathname || '/' };
      var hasCampaign = false;
      for (var i = 0; i < allowed.length; i++) {
        var key = allowed[i];
        var value = query.get(key);
        if (value && value.length <= 300 && /^[A-Za-z0-9._~:-]+$/.test(value)) {
          touch[key] = value;
          hasCampaign = true;
        }
      }
      var ref = document.referrer ? new URL(document.referrer) : null;
      if (ref && /^https?:$/.test(ref.protocol) && ref.hostname.replace(/^www[.]/, '') !== config.hostname) touch.referrer = ref.origin;
      var firstKey = 'p5_attribution_first_v1';
      var latestKey = 'p5_attribution_latest_v1';
      if (!sessionStorage.getItem(firstKey)) sessionStorage.setItem(firstKey, JSON.stringify(touch));
      if (hasCampaign || !sessionStorage.getItem(latestKey)) sessionStorage.setItem(latestKey, JSON.stringify(touch));
    } catch (e) { /* Attribution must never block a form. */ }
  }
  function revokeTags() {
    window.gtag('consent', 'update', denied);
    try { sessionStorage.removeItem('p5_attribution_first_v1'); sessionStorage.removeItem('p5_attribution_latest_v1'); sessionStorage.removeItem('p5_entry_path'); } catch (e) {}
    try { localStorage.removeItem('p5.quote-attribution.v1'); } catch (e) {}
    try {
      document.cookie.split(';').forEach(function (item) {
        var name = item.trim().split('=', 1)[0];
        if (/^(_ga|_gid|_gcl_|_fbp$|_fbc$|hubspotutk$|__hstc$|__hssc$|__hssrc$)/.test(name)) {
          document.cookie = name + '=; Max-Age=0; Path=/; SameSite=Lax';
        }
      });
    } catch (e) {}
  }

  window.__p5RefreshCampaign = function () { if (eligible()) loadTags(); else revokeTags(); };
  window.addEventListener('p5:optional-tracking-consent', function (event) {
    if (event && event.detail && event.detail.allowed === true) loadTags();
    else revokeTags();
  });
  if (eligible()) loadTags();
  else revokeTags();
})();`;
}
