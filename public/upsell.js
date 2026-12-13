/*!
 * One-click upsell — buttons on an external offers page charge the card the
 * buyer just used, without typing card or personal details again.
 * Guide: UPSELL.md in the checkout repository.
 *
 *   <script src="https://YOUR-CHECKOUT-DOMAIN/upsell.js" defer></script>
 *
 *   <button data-upsell="offer-slug">Yes, add it for R99</button>
 *   <a href="https://next-page" data-upsell-decline>No thanks</a>
 *
 * Optional on the button:
 *   data-next="https://..."           where to go after paying (default: the offer's
 *                                     "upsell URL" in the admin, else the success page)
 *   data-loading-text="Processing..." text while charging
 *
 * Events on window: upsell:success, upsell:error, upsell:declined (detail has the info)
 */
(function () {
  "use strict";
  if (window.CheckoutUpsell) return;

  var script =
    document.currentScript ||
    (function () {
      var all = document.getElementsByTagName("script");
      for (var i = all.length - 1; i >= 0; i--) {
        if (/\/upsell\.js(\?|$)/.test(all[i].src)) return all[i];
      }
      return null;
    })();
  var BASE = ((script && script.getAttribute("data-base")) || (script && new URL(script.src).origin) || "").replace(/\/+$/, "");
  var STORAGE_KEY = "checkout_upsell_token";
  var PAYSTACK_JS = "https://js.paystack.co/v2/inline.js";

  var MESSAGES = {
    en: {
      processing: "Processing...",
      waiting: "Your payment is still being confirmed. You can check again shortly.",
      expired: "This offer has expired.",
      missing: "We couldn't find your previous purchase. Please use the link from your checkout.",
      failed: "We couldn't process this offer. Please try again.",
      cancelled: "Payment cancelled.",
    },
    pt: {
      processing: "Processando...",
      waiting: "Seu pagamento ainda está sendo confirmado. Você pode verificar novamente em instantes.",
      expired: "Esta oferta expirou.",
      missing: "Não encontramos sua compra anterior. Use o link que veio do checkout.",
      failed: "Não conseguimos processar esta oferta. Tente novamente.",
      cancelled: "Pagamento cancelado.",
    },
    es: {
      processing: "Procesando...",
      waiting: "Tu pago todavía se está confirmando. Puedes volver a comprobarlo en unos instantes.",
      expired: "Esta oferta ha expirado.",
      missing: "No encontramos tu compra anterior. Usa el enlace que vino del checkout.",
      failed: "No pudimos procesar esta oferta. Inténtalo de nuevo.",
      cancelled: "Pago cancelado.",
    },
  };

  // ---------- token: from the URL (?ot=), kept for the rest of the visit ----------

  function readToken() {
    var fromUrl = new URLSearchParams(window.location.search).get("ot");
    try {
      if (fromUrl) sessionStorage.setItem(STORAGE_KEY, fromUrl);
      return fromUrl || sessionStorage.getItem(STORAGE_KEY);
    } catch (e) {
      return fromUrl;
    }
  }
  var TOKEN = readToken();

  function withToken(href) {
    if (!TOKEN || !href) return href;
    try {
      var url = new URL(href, window.location.href);
      if (!/^https?:$/.test(url.protocol)) return href;
      url.searchParams.set("ot", TOKEN);
      return url.toString();
    } catch (e) {
      return href;
    }
  }

  // ---------- helpers ----------

  function lang(el) {
    var l = ((el && el.getAttribute("data-lang")) || document.documentElement.lang || "en").slice(0, 2).toLowerCase();
    return MESSAGES[l] ? l : "en";
  }

  function emit(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent("upsell:" + name, { detail: detail }));
    } catch (e) {
      /* old browsers */
    }
  }

  function post(path, body) {
    return fetch(BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          data.httpStatus = res.status;
          return data;
        });
    });
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[src="' + src + '"]');
      if (existing && window.PaystackPop) return resolve();
      var s = document.createElement("script");
      s.src = src;
      s.onload = function () {
        resolve();
      };
      s.onerror = function () {
        reject(new Error("Failed to load " + src));
      };
      document.head.appendChild(s);
    });
  }

  function firePixel(purchase) {
    if (!purchase || !purchase.pixel_ids || !purchase.pixel_ids.length) return;
    if (!window.fbq) {
      /* eslint-disable */
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
      /* eslint-enable */
    }
    var payload = { value: purchase.value, currency: purchase.currency, content_name: purchase.content_name };
    purchase.pixel_ids.forEach(function (id) {
      window.fbq("init", id);
      // eventID matches the server-side (CAPI) event so Facebook counts it once
      window.fbq("trackSingle", id, "Purchase", payload, { eventID: purchase.event_id });
    });
  }

  // ---------- button state ----------

  function setBusy(btn, busy) {
    if (!btn) return;
    if (busy) {
      if (btn.getAttribute("data-upsell-original") === null) {
        btn.setAttribute("data-upsell-original", btn.innerHTML);
      }
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      btn.style.pointerEvents = "none";
      btn.style.opacity = "0.7";
      btn.textContent = btn.getAttribute("data-loading-text") || MESSAGES[lang(btn)].processing;
    } else {
      var original = btn.getAttribute("data-upsell-original");
      if (original !== null) btn.innerHTML = original;
      btn.removeAttribute("data-upsell-original");
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.style.pointerEvents = "";
      btn.style.opacity = "";
    }
  }

  function showMessage(btn, text) {
    if (!btn) return;
    var msg = btn.nextElementSibling;
    if (!msg || !msg.hasAttribute("data-upsell-message")) {
      msg = document.createElement("p");
      msg.setAttribute("data-upsell-message", "");
      msg.setAttribute("role", "alert");
      msg.style.cssText = "margin:8px 0 0;font-size:14px;color:#b91c1c;text-align:center";
      btn.insertAdjacentElement("afterend", msg);
    }
    msg.textContent = text || "";
    msg.hidden = !text;
  }

  // ---------- flow ----------

  var busy = false;

  function finish(btn, offer, data) {
    busy = false;
    emit("success", { offer: offer, order_id: data.order_id, status: data.status });
    if (data.status === "paid") firePixel(data.purchase);
    setTimeout(function () {
      window.location.href = data.next_url;
    }, data.status === "paid" ? 400 : 0);
  }

  function fail(btn, offer, data) {
    busy = false;
    setBusy(btn, false);
    var m = MESSAGES[lang(btn)];
    var code = data && data.code;
    // not_paid: the buyer came here before the main purchase was confirmed (it still may be)
    var text = code === "expired" ? m.expired : code === "missing_token" ? m.missing : code === "not_paid" ? m.waiting : m.failed;
    showMessage(btn, text);
    if (data && data.message) console.error("[CheckoutUpsell] " + (data.code || "error") + ": " + data.message);
    emit("error", { offer: offer, code: data && data.code, message: data && data.message });
  }

  function popupFallback(btn, offer, next, data) {
    loadScript(PAYSTACK_JS)
      .then(function () {
        new window.PaystackPop().resumeTransaction(data.access_code, {
          onSuccess: function () {
            if (offer === "cart") confirmCart(btn, next, data.order_id, 0);
            else confirm(btn, offer, next, data.order_id, 0);
          },
          onCancel: function () {
            busy = false;
            setBusy(btn, false);
            showMessage(btn, MESSAGES[lang(btn)].cancelled);
          },
          onError: function (err) {
            fail(btn, offer, { code: "popup_error", message: err && err.message });
          },
        });
      })
      .catch(function (err) {
        fail(btn, offer, { code: "popup_error", message: err.message });
      });
  }

  // Paystack's record can lag the popup by a moment — retry a few times
  function confirm(btn, offer, next, orderId, attempt) {
    post("/api/upsell/confirm", { token: TOKEN, order_id: orderId, next: next })
      .then(function (data) {
        if (data.status === "paid" || data.status === "already_paid") return finish(btn, offer, data);
        if (data.httpStatus === 402 && attempt < 4) {
          return setTimeout(function () {
            confirm(btn, offer, next, orderId, attempt + 1);
          }, 1500);
        }
        fail(btn, offer, data);
      })
      .catch(function (err) {
        fail(btn, offer, { code: "network", message: err.message });
      });
  }

  function accept(offer, opts, btn) {
    opts = opts || {};
    if (busy) return;
    if (!TOKEN) return fail(btn, offer, { code: "missing_token", message: "No ?ot= token in this page's URL." });
    busy = true;
    showMessage(btn, "");
    setBusy(btn, true);

    var next = opts.next || null;
    post("/api/upsell/charge", { token: TOKEN, offer: offer, next: next })
      .then(function (data) {
        if (data.status === "paid" || data.status === "already_paid" || data.status === "processing") {
          return finish(btn, offer, data);
        }
        if (data.status === "action_required") return popupFallback(btn, offer, next, data);
        fail(btn, offer, data);
      })
      .catch(function (err) {
        fail(btn, offer, { code: "network", message: err.message });
      });
  }

  // Keep the buyer on this page while Paystack catches up. A pending result is
  // never treated as success, and the server reuses the same payment reference.
  function confirmCart(btn, next, orderId, attempt) {
    if (attempt >= 30) {
      busy = false;
      setBusy(btn, false);
      var waitingMessage = MESSAGES[lang(btn)].waiting;
      showMessage(btn, waitingMessage);
      emit("waiting", { order_id: orderId });
      return;
    }
    var delay = Math.min(5000 + attempt * 5000, 30000);
    setTimeout(function () {
      post("/api/upsell/confirm", { token: TOKEN, order_id: orderId, next: next })
        .then(function (data) {
          if (data.status === "paid" || data.status === "already_paid") {
            return finish(btn, "cart", data);
          }
          if (data.httpStatus === 402) return confirmCart(btn, next, orderId, attempt + 1);
          fail(btn, "cart", data);
        })
        .catch(function () {
          confirmCart(btn, next, orderId, attempt + 1);
        });
    }, delay);
  }

  function acceptCart(items, opts) {
    opts = opts || {};
    if (busy) return;
    if (!TOKEN) return fail(null, "cart", { code: "missing_token", message: "No ?ot= token in this page's URL." });
    if (!Array.isArray(items) || !items.length) {
      return fail(null, "cart", { code: "invalid_cart", message: "The offer cart is empty." });
    }

    busy = true;
    emit("processing", { items: items });
    var next = opts.next || null;
    post("/api/upsell/charge-cart", { token: TOKEN, items: items, next: next })
      .then(function (data) {
        if (data.status === "paid" || data.status === "already_paid") {
          return finish(null, "cart", data);
        }
        if (data.status === "processing") {
          emit("checking", { order_id: data.order_id });
          return confirmCart(null, next, data.order_id, 0);
        }
        if (data.status === "action_required") return popupFallback(null, "cart", next, data);
        fail(null, "cart", data);
      })
      .catch(function (err) {
        fail(null, "cart", { code: "network", message: err.message });
      });
  }

  document.addEventListener(
    "click",
    function (e) {
      var target = e.target && e.target.closest ? e.target : null;
      if (!target) return;

      var btn = target.closest("[data-upsell]");
      if (btn) {
        e.preventDefault();
        accept(btn.getAttribute("data-upsell"), { next: btn.getAttribute("data-next") }, btn);
        return;
      }

      var decline = target.closest("[data-upsell-decline]");
      if (decline) {
        emit("declined", {});
        var href = decline.getAttribute("href");
        // Carry the token so the next offer page is one click too
        if (href && href.charAt(0) !== "#") decline.setAttribute("href", withToken(href));
      }
    },
    true
  );

  try {
    var link = document.createElement("link");
    link.rel = "preconnect";
    link.href = BASE;
    document.head.appendChild(link);
  } catch (e) {
    /* ignore */
  }

  window.CheckoutUpsell = {
    accept: function (offer, opts) {
      accept(offer, opts, null);
    },
    hasToken: function () {
      return !!TOKEN;
    },
    acceptCart: acceptCart,
  };
})();
