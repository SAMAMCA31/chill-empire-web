/*
 * Chill Empire — ads.js (Phase 3a: AdMob, test ad units)
 *
 * Thin wrapper around @capacitor-community/admob, plus AdPolicy — the
 * tunable interstitial frequency cap CLAUDE.md's Phase 3a asks for as its
 * own module. Exposes window.ChillAds. Everything here no-ops harmlessly
 * when there's no native AdMob plugin (plain browser preview) — game.js's
 * own simulated-ad fallback in playAd() takes over in that case.
 *
 * Ad ids: LIVE_IDS carries the real account's units (Android rewarded +
 * interstitial are live; iOS still falls back to Google's public TEST ids
 * until an iOS app exists in AdMob). TEST_MODE=true forces test creatives
 * everywhere — see the note at its declaration.
 *
 * Consent (GDPR consent form) and iOS App Tracking Transparency are
 * intentionally NOT wired here — CLAUDE.md scopes that to Phase 4 (App
 * Store readiness / privacy manifest), since it involves account-level
 * privacy-policy and regional-compliance decisions this phase doesn't make.
 */
(function () {
  "use strict";

  // TEST_MODE forces Google's public test creatives everywhere (safe to
  // watch/click). Emulators always get test ads from the SDK regardless,
  // so leaving this false is fine for emulator work — but flip it to true
  // before any heavy ad-flow testing on a REAL device: repeatedly watching
  // your own live ads is an AdMob policy violation that can get the
  // account limited.
  var TEST_MODE = false;

  // Live ad units (user's AdMob account). The AdMob app "Chill-Empire" was
  // created as an iOS app — these units belong to iOS (confirmed with the
  // user 2026-08-28 after first wiring them to Android by mistake).
  // ANDROID still runs Google's public TEST ids until the user adds an
  // Android app + units in AdMob.
  var LIVE_IDS = {
    rewarded: {
      android: "ca-app-pub-3940256099942544/5224354917", // TEST — no Android AdMob app yet
      ios: "ca-app-pub-6405173369238163/2186687312"
    },
    interstitial: {
      android: "ca-app-pub-3940256099942544/1033173712", // TEST — no Android AdMob app yet
      ios: "ca-app-pub-6405173369238163/2290629092"
    }
  };
  var TEST_IDS = {
    rewarded: {
      android: "ca-app-pub-3940256099942544/5224354917",
      ios: "ca-app-pub-3940256099942544/1712485313"
    },
    interstitial: {
      android: "ca-app-pub-3940256099942544/1033173712",
      ios: "ca-app-pub-3940256099942544/4411468910"
    }
  };

  function platform() {
    return (window.Capacitor && Capacitor.getPlatform) ? Capacitor.getPlatform() : "web";
  }
  function adUnit(kind) {
    var ids = TEST_MODE ? TEST_IDS : LIVE_IDS;
    return ids[kind][platform() === "ios" ? "ios" : "android"];
  }
  function admob() {
    return (window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform() &&
      Capacitor.Plugins && Capacitor.Plugins.AdMob) || null;
  }
  function isNativeAdsAvailable() {
    return !!admob();
  }
  // addListener's return shape isn't consistent across plugin versions —
  // some resolve a Promise<PluginListenerHandle> per the .d.ts, this plugin
  // (@capacitor-community/admob 8.1.0) hands the handle back synchronously.
  // Handle both rather than assume either.
  function onEvent(a, name, fn) {
    var result = a.addListener(name, fn);
    var handle = null;
    if (result && typeof result.then === "function") {
      result.then(function (h) { handle = h; });
    } else {
      handle = result;
    }
    return function remove() { if (handle && handle.remove) handle.remove(); };
  }
  // adInProgress needs to come back down even if the SDK never fires the
  // Dismissed event we're relying on (a crash, a dropped callback) — a
  // stuck-true flag would silently block every welcome-back modal and
  // interstitial for the rest of the session. 60s comfortably outlasts any
  // legitimate ad view.
  function armAdInProgress() {
    AdPolicy.adInProgress = true;
    var timer = setTimeout(function () { AdPolicy.adInProgress = false; }, 60000);
    return function disarm() { clearTimeout(timer); AdPolicy.adInProgress = false; };
  }

  function init() {
    var a = admob();
    if (!a) return;
    // iOS App Tracking Transparency (Phase 4 requirement): ask before the
    // SDK initializes so AdMob knows whether it may personalize. The user
    // can decline — ads still serve, just non-personalized. Android has no
    // ATT; the guard keeps it a no-op there. NSUserTrackingUsageDescription
    // is already in Info.plist.
    var att = (platform() === "ios" && a.requestTrackingAuthorization)
      ? a.requestTrackingAuthorization().catch(function () {})
      : Promise.resolve();
    att.then(function () {
      a.initialize({ initializeForTesting: TEST_MODE }).catch(function () {});
    });
  }

  // Shows a rewarded ad. Calls cb() only once the user actually earns the
  // reward. Calls onUnavailable() if there's no ads plugin, the ad fails to
  // load/show, or the user dismisses it before earning the reward — never
  // both, and never neither (game.js needs exactly one outcome to react to).
  function showRewarded(cb, onUnavailable) {
    var a = admob();
    if (!a) { if (onUnavailable) onUnavailable(); return; }
    var disarm = armAdInProgress();
    var earned = false;
    // adInProgress only comes down on Dismissed, not on reward-earned —
    // the ad's "Reward granted" end card stays on screen (and the host
    // Activity stays paused) until the user closes it, which can be many
    // seconds after showRewardVideoAd()'s promise already resolved. Clearing
    // the flag on reward-earned instead of on Dismissed let a real
    // welcome-back modal through after that gap, on a device.
    var removeListener = onEvent(a, "onRewardedVideoAdDismissed", function () {
      removeListener();
      disarm();
      if (!earned && onUnavailable) onUnavailable();
    });

    a.prepareRewardVideoAd({ adId: adUnit("rewarded"), isTesting: TEST_MODE })
      .then(function () { return a.showRewardVideoAd(); })
      .then(function () {
        earned = true;
        cb(); // grant the reward now — don't wait for the end card to close
      })
      .catch(function () {
        removeListener();
        disarm();
        if (onUnavailable) onUnavailable();
      });
  }

  // ---------- AdPolicy: interstitial frequency cap ----------
  // Rules from CLAUDE.md Phase 3a: max 1 per 3 minutes, never in a brand-new
  // player's first 10 minutes, never while actively tapping. game.js flips
  // isNewPlayerSession once (right after boot, from the same hadSavedGame
  // flag that gates the offline-earnings check) and pings markTapped() on
  // every tap; everything else lives in here so the caps stay tunable in
  // one place without touching call sites.
  var AdPolicy = {
    COOLDOWN_MS: 3 * 60 * 1000,
    NEW_PLAYER_GRACE_MS: 10 * 60 * 1000,
    TAP_QUIET_MS: 2000,
    sessionStart: Date.now(),
    lastShownAt: 0,
    tappingUntil: 0,
    isNewPlayerSession: false,
    // True for the whole span from "we asked to show an ad" to "that ad's
    // activity is gone" — showing a full-screen ad pauses/resumes the host
    // Activity just like a real backgrounding does, so without this flag
    // game.js's onForeground() would mistake every ad close for the player
    // actually returning and pop a welcome-back modal / chain another
    // interstitial. Found by watching it happen live on a device.
    adInProgress: false,

    markTapped: function () {
      this.tappingUntil = Date.now() + this.TAP_QUIET_MS;
    },
    canShow: function () {
      var now = Date.now();
      if (window.ChillIAP && ChillIAP.hasNoInterstitials()) return false; // remove_ads_pack owned
      if (this.isNewPlayerSession && (now - this.sessionStart) < this.NEW_PLAYER_GRACE_MS) return false;
      if (now < this.tappingUntil) return false;
      if (now - this.lastShownAt < this.COOLDOWN_MS) return false;
      return true;
    },
    maybeShowInterstitial: function () {
      var self = this;
      if (!self.canShow()) return;
      // Platform adapter route (Phase 5, e.g. YouTube Playables) — same
      // frequency caps apply; the adapter only supplies the delivery.
      var p = window.ChillPlatform && window.ChillPlatform.showInterstitial;
      if (p) {
        self.lastShownAt = Date.now();
        p();
        return;
      }
      var a = admob();
      if (!a) return; // no interstitials in browser preview — nothing to fall back to, and nothing lost
      self.lastShownAt = Date.now(); // set before the async call so overlapping triggers can't double-show
      var disarm = armAdInProgress();
      var removeListener = onEvent(a, "interstitialAdDismissed", function () {
        removeListener();
        disarm();
      });
      a.prepareInterstitial({ adId: adUnit("interstitial"), isTesting: TEST_MODE })
        .then(function () { return a.showInterstitial(); })
        .catch(function () {
          removeListener();
          disarm();
        });
    }
  };

  window.ChillAds = {
    init: init,
    showRewarded: showRewarded,
    isNativeAdsAvailable: isNativeAdsAvailable,
    AdPolicy: AdPolicy
  };
})();
