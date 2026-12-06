/*!
 * Checkout Popup — opens a payment-only popup (price + card) on any external page.
 * The external page supplies the buyer's details; the popup only takes payment.
 * Full guide: EMBED.md in the checkout repository.
 *
 *   <script src="https://YOUR-CHECKOUT-DOMAIN/embed.js" defer></script>
 *
 *   CheckoutPopup.open("product-slug", {
 *     buyer:    { name: "Maria Silva", email: "maria@email.com", phone: "+27821234567" },
 *     shipping: { address_line: "12 Long St", city: "Cape Town", postal_code: "8001", country: "South Africa" },
 *   });
 */
(function () {
  "use strict";
  if (window.CheckoutPopup) return;

  var script =
    document.currentScript ||
    (function () {
      var all = document.getElementsByTagName("script");
      for (var i = all.length - 1; i >= 0; i--) {
        if (/\/embed\.js(\?|$)/.test(all[i].src)) return all[i];
      }
      return null;
    })();

  var BASE = ((script && script.getAttribute("data-base")) || (script && new URL(script.src).origin) || "").replace(/\/+$/, "");
  var ORIGIN = new URL(BASE, window.location.href).origin;

  var FORWARD_PARAMS = /^(utm_.+|src|sck|fbclid|gclid|ttclid)$/;
  var TRACKING_KEYS = ["src", "sck", "utm_source", "utm_campaign", "utm_medium", "utm_content", "utm_term"];
  var EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  var Z = 2147483000;
  var css =
    ".cpop-overlay{position:fixed;inset:0;z-index:" + Z + ";display:flex;align-items:center;justify-content:center;" +
    "padding:16px;background:rgba(17,24,39,.6);opacity:0;transition:opacity .2s ease}" +
    ".cpop-overlay.cpop-open{opacity:1}" +
    ".cpop-box{position:relative;width:100%;max-width:460px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);" +
    "overflow-y:auto;-webkit-overflow-scrolling:touch;background:#fff;border-radius:16px;" +
    "box-shadow:0 25px 50px -12px rgba(0,0,0,.35);transform:translateY(16px) scale(.98);transition:transform .25s ease}" +
    ".cpop-open .cpop-box{transform:none}" +
    ".cpop-bar{position:sticky;top:0;z-index:2;display:flex;justify-content:flex-end;height:0}" +
    ".cpop-close{margin:14px 12px 0 0;width:32px;height:32px;border:0;border-radius:999px;background:rgba(243,244,246,.95);" +
    "color:#374151;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}" +
    ".cpop-close:hover{background:#e5e7eb}.cpop-close svg{width:18px;height:18px}" +
    ".cpop-frame{display:block;width:100%;height:320px;border:0;background:#fff;border-radius:16px}" +
    ".cpop-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#fff;border-radius:16px}" +
    ".cpop-spin{width:28px;height:28px;border:3px solid #e5e7eb;border-top-color:#111827;border-radius:50%;animation:cpop-spin .7s linear infinite}" +
    "@keyframes cpop-spin{to{transform:rotate(360deg)}}" +
    "@media (max-width:520px){.cpop-overlay{align-items:flex-end;padding:0}" +
    ".cpop-box{max-width:none;max-height:94vh;max-height:94dvh;border-radius:16px 16px 0 0;transform:translateY(100%)}" +
    ".cpop-frame,.cpop-loading{border-radius:16px 16px 0 0}}";

  var state = null;

  function injectStyles() {
    if (document.getElementById("cpop-styles")) return;
    var style = document.createElement("style");
    style.id = "cpop-styles";
    style.textContent = css;
    document.head.appendChild(style);
  }

  function clean(value) {
    return value === undefined || value === null ? "" : String(value).trim();
  }

  function emit(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent("checkout-popup:" + name, { detail: detail }));
    } catch (e) {
      /* very old browsers */
    }
  }

  function fail(slug, errors) {
    console.error("[CheckoutPopup] " + errors.join(" | "));
    emit("error", { slug: slug, errors: errors });
  }

  // Non-sensitive options go in the iframe URL; buyer details go by postMessage only
  function buildUrl(slug, opts) {
    var url = new URL(BASE + "/checkout/" + encodeURIComponent(slug));
    new URLSearchParams(window.location.search).forEach(function (value, key) {
      if (FORWARD_PARAMS.test(key)) url.searchParams.set(key, value);
    });
    if (opts.amount) url.searchParams.set("amount", clean(opts.amount).replace(",", "."));
    if (opts.lang) url.searchParams.set("lang", clean(opts.lang));
    if (opts.currency) url.searchParams.set("currency", clean(opts.currency).toUpperCase());
    url.searchParams.set("embed", "1");
    return url.toString();
  }

  function buildInit(opts) {
    var b = opts.buyer || {};
    var s = opts.shipping || {};
    var host = new URLSearchParams(window.location.search);
    var tracking = {};
    var given = opts.tracking || {};
    TRACKING_KEYS.forEach(function (key) {
      var v = clean(given[key]) || clean(host.get(key));
      if (v) tracking[key] = v;
    });
    var msg = {
      type: "checkout-embed:init",
      buyer: { name: clean(b.name), email: clean(b.email).toLowerCase(), phone: clean(b.phone) },
      tracking: tracking,
    };
    if (opts.shipping) {
      msg.shipping = {
        address_line: clean(s.address_line),
        city: clean(s.city),
        postal_code: clean(s.postal_code),
        country: clean(s.country),
      };
    }
    return msg;
  }

  function open(slug, opts) {
    opts = opts || {};
    if (!slug) return fail(slug, ["product slug is required"]);

    var init = buildInit(opts);
    var errors = [];
    if (!init.buyer.name) errors.push("buyer.name is required");
    if (!init.buyer.email) errors.push("buyer.email is required");
    else if (!EMAIL_PATTERN.test(init.buyer.email)) errors.push("buyer.email is not a valid email");
    if (!init.buyer.phone) errors.push("buyer.phone is required");
    if (errors.length) return fail(slug, errors);

    if (state) close();
    injectStyles();

    var overlay = document.createElement("div");
    overlay.className = "cpop-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    var box = document.createElement("div");
    box.className = "cpop-box";

    var bar = document.createElement("div");
    bar.className = "cpop-bar";
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "cpop-close";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 18L18 6M6 6l12 12"/></svg>';
    closeBtn.addEventListener("click", close);
    bar.appendChild(closeBtn);

    var loading = document.createElement("div");
    loading.className = "cpop-loading";
    loading.innerHTML = '<div class="cpop-spin"></div>';

    var iframe = document.createElement("iframe");
    iframe.className = "cpop-frame";
    iframe.title = "Checkout";
    iframe.src = buildUrl(slug, opts);
    iframe.setAttribute("allow", "payment *; publickey-credentials-get *");

    box.appendChild(bar);
    box.appendChild(iframe);
    box.appendChild(loading);
    overlay.appendChild(box);
    overlay.addEventListener("mousedown", function (e) {
      if (e.target === overlay) close();
    });

    var prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.appendChild(overlay);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        overlay.classList.add("cpop-open");
      });
    });

    state = { overlay: overlay, iframe: iframe, loading: loading, prevOverflow: prevOverflow, slug: slug, init: init };
    emit("open", { slug: slug });
  }

  function close() {
    if (!state) return;
    var s = state;
    state = null;
    document.documentElement.style.overflow = s.prevOverflow;
    s.overlay.classList.remove("cpop-open");
    setTimeout(function () {
      if (s.overlay.parentNode) s.overlay.parentNode.removeChild(s.overlay);
    }, 220);
    emit("close", { slug: s.slug });
  }

  function hideLoading() {
    if (state && state.loading.parentNode) state.loading.parentNode.removeChild(state.loading);
  }

  window.addEventListener("message", function (e) {
    if (!state || e.origin !== ORIGIN || e.source !== state.iframe.contentWindow) return;
    var data = e.data || {};
    switch (data.type) {
      case "checkout-embed:ready":
        // Buyer details only ever go to the checkout's own origin
        state.iframe.contentWindow.postMessage(state.init, ORIGIN);
        hideLoading();
        break;
      case "checkout-embed:resize":
        if (typeof data.height === "number" && data.height > 0) {
          state.iframe.style.height = Math.max(160, data.height) + "px";
        }
        break;
      case "checkout-embed:error":
        fail(state.slug, data.errors || ["unknown error"]);
        break;
      case "checkout-embed:redirect":
        if (typeof data.url === "string" && /^https?:\/\//i.test(data.url)) {
          emit("success", { slug: state.slug, order_id: data.order_id || null, url: data.url });
          window.location.href = data.url;
        }
        break;
    }
  });

  document.addEventListener("keydown", function (e) {
    if (state && (e.key === "Escape" || e.key === "Esc")) close();
  });

  // ---------- No-code usage: data-* attributes and/or a form ----------

  function slugFromHref(href) {
    try {
      var m = new URL(href, window.location.href).pathname.match(/\/checkout\/([^/?#]+)/);
      return m ? decodeURIComponent(m[1]) : null;
    } catch (e) {
      return null;
    }
  }

  function readForm(form) {
    var out = {};
    if (!form) return out;
    var data = new FormData(form);
    data.forEach(function (value, key) {
      if (typeof value === "string") out[key] = value;
    });
    return out;
  }

  // Attribute on the button wins over the form field with the same name
  function pick(el, form, attr, field) {
    return clean(el.getAttribute("data-" + attr)) || clean(form[field]);
  }

  document.addEventListener(
    "click",
    function (e) {
      var el = e.target && e.target.closest && e.target.closest("[data-checkout]");
      if (!el) return;
      var slug = el.getAttribute("data-checkout") || slugFromHref(el.getAttribute("href") || "");
      if (!slug) return;
      e.preventDefault();

      var formSelector = el.getAttribute("data-checkout-form");
      var formEl = formSelector ? document.querySelector(formSelector) : el.closest("form");
      if (formEl && typeof formEl.reportValidity === "function" && !formEl.reportValidity()) return;
      var form = readForm(formEl);

      var shipping = {
        address_line: pick(el, form, "address-line", "address_line"),
        city: pick(el, form, "city", "city"),
        postal_code: pick(el, form, "postal-code", "postal_code"),
        country: pick(el, form, "country", "country"),
      };
      var hasShipping = shipping.address_line || shipping.city || shipping.postal_code || shipping.country;

      open(slug, {
        buyer: {
          name: pick(el, form, "name", "name"),
          email: pick(el, form, "email", "email"),
          phone: pick(el, form, "phone", "phone"),
        },
        shipping: hasShipping ? shipping : undefined,
        amount: pick(el, form, "amount", "amount"),
        lang: el.getAttribute("data-lang"),
        currency: el.getAttribute("data-currency"),
      });
    },
    true
  );

  try {
    var link = document.createElement("link");
    link.rel = "preconnect";
    link.href = ORIGIN;
    document.head.appendChild(link);
  } catch (e) {
    /* ignore */
  }

  window.CheckoutPopup = { open: open, close: close };
})();
