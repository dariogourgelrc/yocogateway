/*!
 * Checkout Popup — opens the checkout in a modal instead of a separate page.
 *
 * Usage on any external page:
 *
 *   <script src="https://YOUR-CHECKOUT-DOMAIN/embed.js" defer></script>
 *
 *   <button data-checkout="product-slug">Buy now</button>
 *   <a href="https://YOUR-CHECKOUT-DOMAIN/checkout/product-slug" data-checkout>Buy now</a>
 *
 * Optional attributes on the button:
 *   data-amount="49.90"           flexible ("pay what you want") products
 *   data-lang="pt" | "en" | "es"  checkout language
 *   data-prefill-name / data-prefill-email / data-prefill-phone  (all three needed)
 *
 * JavaScript API:
 *   CheckoutPopup.open("product-slug", { amount: "49.90", lang: "pt" });
 *   CheckoutPopup.close();
 *   window.addEventListener("checkout-popup:success", (e) => console.log(e.detail));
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

  var BASE = (script && script.getAttribute("data-base")) || (script && new URL(script.src).origin) || "";
  BASE = BASE.replace(/\/+$/, "");
  var ORIGIN = new URL(BASE, window.location.href).origin;

  // Tracking params forwarded from the host page into the checkout
  var FORWARD_PARAMS = /^(utm_.+|src|sck|fbclid|gclid|ttclid)$/;

  var Z = 2147483000;
  var css =
    ".cpop-overlay{position:fixed;inset:0;z-index:" + Z + ";display:flex;align-items:center;justify-content:center;" +
    "padding:16px;background:rgba(17,24,39,.6);opacity:0;transition:opacity .2s ease;-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px)}" +
    ".cpop-overlay.cpop-open{opacity:1}" +
    ".cpop-box{position:relative;width:100%;max-width:460px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);" +
    "overflow-y:auto;-webkit-overflow-scrolling:touch;background:#fff;border-radius:16px;" +
    "box-shadow:0 25px 50px -12px rgba(0,0,0,.35);transform:translateY(16px) scale(.98);transition:transform .25s ease}" +
    ".cpop-open .cpop-box{transform:none}" +
    ".cpop-bar{position:sticky;top:0;z-index:2;display:flex;justify-content:flex-end;height:0}" +
    ".cpop-close{margin:10px 10px 0 0;width:32px;height:32px;border:0;border-radius:999px;background:rgba(243,244,246,.95);" +
    "color:#374151;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}" +
    ".cpop-close:hover{background:#e5e7eb}" +
    ".cpop-close svg{width:18px;height:18px}" +
    ".cpop-frame{display:block;width:100%;height:520px;border:0;background:#fff;border-radius:16px}" +
    ".cpop-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#fff;border-radius:16px}" +
    ".cpop-spin{width:28px;height:28px;border:3px solid #e5e7eb;border-top-color:#111827;border-radius:50%;animation:cpop-spin .7s linear infinite}" +
    "@keyframes cpop-spin{to{transform:rotate(360deg)}}" +
    "@media (max-width:520px){.cpop-overlay{align-items:flex-end;padding:0}" +
    ".cpop-box{max-width:none;max-height:94vh;max-height:94dvh;border-radius:16px 16px 0 0;transform:translateY(100%)}" +
    ".cpop-frame,.cpop-loading{border-radius:16px 16px 0 0}}";

  var state = null; // { overlay, iframe, prevOverflow, slug }

  function injectStyles() {
    if (document.getElementById("cpop-styles")) return;
    var style = document.createElement("style");
    style.id = "cpop-styles";
    style.textContent = css;
    document.head.appendChild(style);
  }

  function buildUrl(slug, opts) {
    var url = new URL(BASE + "/checkout/" + encodeURIComponent(slug));
    var host = new URLSearchParams(window.location.search);
    host.forEach(function (value, key) {
      if (FORWARD_PARAMS.test(key)) url.searchParams.set(key, value);
    });
    if (opts.amount) url.searchParams.set("amount", String(opts.amount).replace(",", "."));
    if (opts.lang) url.searchParams.set("lang", opts.lang);
    if (opts.name && opts.email && opts.phone) {
      url.searchParams.set("prefill_name", opts.name);
      url.searchParams.set("prefill_email", opts.email);
      url.searchParams.set("prefill_phone", opts.phone);
    }
    url.searchParams.set("embed", "1");
    return url.toString();
  }

  function emit(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent("checkout-popup:" + name, { detail: detail }));
    } catch (e) {
      /* old browsers */
    }
  }

  function open(slug, opts) {
    if (!slug) throw new Error("CheckoutPopup.open: product slug is required");
    opts = opts || {};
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
    // next frame → trigger the CSS transition
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        overlay.classList.add("cpop-open");
      });
    });

    state = { overlay: overlay, iframe: iframe, loading: loading, prevOverflow: prevOverflow, slug: slug };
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

  window.addEventListener("message", function (e) {
    if (!state || e.origin !== ORIGIN || e.source !== state.iframe.contentWindow) return;
    var data = e.data || {};
    switch (data.type) {
      case "checkout-embed:ready":
        if (state.loading.parentNode) state.loading.parentNode.removeChild(state.loading);
        break;
      case "checkout-embed:resize":
        if (typeof data.height === "number" && data.height > 0) {
          state.iframe.style.height = Math.max(200, data.height) + "px";
        }
        if (state.loading.parentNode) state.loading.parentNode.removeChild(state.loading);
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

  function slugFromHref(href) {
    try {
      var m = new URL(href, window.location.href).pathname.match(/\/checkout\/([^/?#]+)/);
      return m ? decodeURIComponent(m[1]) : null;
    } catch (e) {
      return null;
    }
  }

  // Delegated so buttons added later (page builders, SPAs) work too
  document.addEventListener(
    "click",
    function (e) {
      var el = e.target && e.target.closest && e.target.closest("[data-checkout]");
      if (!el) return;
      var slug = el.getAttribute("data-checkout") || slugFromHref(el.getAttribute("href") || "");
      if (!slug) return;
      e.preventDefault();
      open(slug, {
        amount: el.getAttribute("data-amount"),
        lang: el.getAttribute("data-lang"),
        name: el.getAttribute("data-prefill-name"),
        email: el.getAttribute("data-prefill-email"),
        phone: el.getAttribute("data-prefill-phone"),
      });
    },
    true
  );

  // Warm up the connection so the popup opens faster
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
