/*
 * Chill Empire — YouTube Playables platform adapter (Phase 5)
 *
 * Loaded AFTER the Playables SDK (<script src="https://www.youtube.com/game_api/v1">)
 * and BEFORE the game scripts, per the SDK's "must load before any game
 * code" rule. Implements the window.ChillPlatform contract game.js probes
 * for (storageSet/storageGet/storageRemove, showRewarded, showInterstitial,
 * isAudioMuted, ready) on top of ytgame:
 *
 *   - persistence  -> ytgame.game.saveData()/loadData() (YouTube cloud save,
 *                     3 MiB limit — our base64 save is a few KB)
 *   - rewarded ads -> ytgame.ads.requestRewardedAd(rewardId)
 *   - interstitial -> ytgame.ads.requestInterstitialAd() (AdPolicy's
 *                     frequency caps still gate every call)
 *   - audio        -> ytgame.system.isAudioEnabled()/onAudioEnabledChange
 *   - lifecycle    -> firstFrameReady() at first paint, gameReady() when
 *                     game.js signals interactive; onPause flushes a save
 *
 * Outside the Playables iframe (local preview of the dist build) ytgame is
 * absent: every method falls back to localStorage / the game's own
 * simulated-ad modal, so the dist stays testable in a plain browser.
 */
(function () {
  "use strict";

  function yt() {
    return (typeof ytgame !== "undefined" && ytgame.IN_PLAYABLES_ENV) ? ytgame : null;
  }

  var audioMuted = false;
  var g = yt();
  if (g) {
    try { audioMuted = !g.system.isAudioEnabled(); } catch (e) {}
    try {
      g.system.onAudioEnabledChange(function (enabled) { audioMuted = !enabled; });
    } catch (e) {}
    // Rendering starts as soon as scripts run — the DOM is static HTML.
    try { g.game.firstFrameReady(); } catch (e) {}
  }

  window.ChillPlatform = {
    // ---- persistence: single-blob cloud save. The game only ever uses one
    // key, so the key argument is accepted-and-ignored in the ytgame path.
    storageSet: function (key, value) {
      var e = yt();
      if (e) { e.game.saveData(value).catch(function () {}); }
      else { try { localStorage.setItem(key, value); } catch (err) {} }
    },
    storageGet: function (key, cb) {
      var e = yt();
      if (e) {
        e.game.loadData().then(function (data) { cb(data || null); })
          .catch(function () { cb(null); });
      } else {
        var v; try { v = localStorage.getItem(key); } catch (err) { v = null; }
        cb(v);
      }
    },
    storageRemove: function (key) {
      var e = yt();
      if (e) { e.game.saveData("").catch(function () {}); }
      else { try { localStorage.removeItem(key); } catch (err) {} }
    },

    // ---- ads. Resolve = reward earned / ad completed; reject = not shown.
    // Outside Playables these are absent-by-behavior: returning false-y
    // isn't possible for a defined method, so instead we only claim the
    // methods when the env exists — see the delete below.
    showRewarded: function (cb, onUnavailable) {
      var e = yt();
      if (!e) { if (onUnavailable) onUnavailable(); return; }
      e.ads.requestRewardedAd("default").then(function () { cb(); })
        .catch(function () { if (onUnavailable) onUnavailable(); });
    },
    showInterstitial: function () {
      var e = yt();
      if (!e) return;
      e.ads.requestInterstitialAd().catch(function () {});
    },

    isAudioMuted: function () { return audioMuted; },

    // ---- called by game.js once everything is built and interactive
    ready: function (hooks) {
      var e = yt();
      // No purchases inside Playables — hide the premium/IAP card entirely.
      var card = document.getElementById("premium-card");
      if (card) card.style.display = "none";
      if (!e) return;
      try { e.game.gameReady(); } catch (err) {}
      try {
        e.system.onPause(function () { if (hooks && hooks.save) hooks.save(); if (hooks && hooks.onPause) hooks.onPause(); });
        e.system.onResume(function () { if (hooks && hooks.onResume) hooks.onResume(); });
      } catch (err) {}
    }
  };

  // Outside the Playables env, let the game's own rewarded-ad fallback (the
  // simulated 5s modal) handle playAd() instead of this adapter: game.js
  // prefers ChillPlatform.showRewarded whenever the method exists, so drop
  // it when there is no real ad backend behind it.
  if (!g) {
    delete window.ChillPlatform.showRewarded;
    delete window.ChillPlatform.showInterstitial;
  }
})();
