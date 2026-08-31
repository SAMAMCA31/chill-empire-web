/*
 * Chill Empire — game.js
 *
 * Phase 0: real game logic, wired to the pixel-faithful markup built from
 * design/Chill Empire.dc.html (artboards 2a-2d). The state, formulas, save
 * format and event system below are ported unchanged from
 * reference/chill-empire-deluxe.html — only the DOM-binding layer (the
 * build-and-render functions and event listeners) was rewritten to target
 * this project's markup/CSS instead of the old prototype's markup.
 *
 * Phase 2: auto-save now targets @capacitor/preferences on-device (falling
 * back to localStorage in a plain browser), fires on the App plugin's
 * pause/resume as well as the 10s interval, and offline earnings are
 * computed both on cold boot and on resume-from-background. Manual
 * export/import (same base64 code as always) stays as the backup/transfer
 * path. Haptics (@capacitor/haptics) on tap and unit milestones.
 *
 * Phase 3a: rewarded ads (js/ads.js, window.ChillAds) wired to the existing
 * playAd(cb) contract — 2x booster, tax write-off, breakdown instant-fix,
 * "double it" on the welcome-back/golden-snowflake/mission rewards.
 * Interstitials fire only at natural breaks (post-prestige, post-rank-up,
 * on resume) through ChillAds.AdPolicy's frequency cap. Test AdMob IDs only
 * — no real account yet.
 *
 * Phase 3b: one in-app purchase (js/iap.js, window.ChillIAP) — "remove_ads_pack",
 * a single non-consumable via direct StoreKit/Play Billing (no RevenueCat,
 * no backend — see iap.js for why). Kills interstitials forever (checked in
 * ads.js's AdPolicy.canShow()) and grants a one-time Frost Gems bundle,
 * tracked in S.gems/S.removeAds like any other save field. Restore
 * Purchases lives on the More screen. Deliberately simpler than CLAUDE.md's
 * original Phase 3b spec (no gem packs, no starter_pack, no vip_monthly) —
 * scope was cut down on purpose to one product for a solo dev shipping fast;
 * more products can reuse this same plumbing later.
 *
 * Phase 3.5: content expansion — City Expansion (2nd prestige layer: fresh
 * run for a permanent global multiplier + background tint), Gem Vault (Time
 * Warps 1h/8h/24h as the gem sinks, plus a once-daily free rewarded-ad
 * warp), thermostat skins (pure-cosmetic CSS filters, gem-priced), Piggy
 * Bank (5% of all earnings, cracked with gems or a rewarded-ad chain),
 * achievement-count gem milestones, day-7 check-in gem bonus, Heatwave
 * Weekend (Sat/Sun ×2, device date), and missions now reroll on a new
 * calendar day (S.msDate). All new state lives on S, so it rides the
 * existing save format; older saves lack the keys and simply keep the
 * declared defaults. Deliberately not built from the Phase 3.5 spec:
 * city-exclusive units and weekend event missions (art/scope).
 *
 * Phase 3c: "light brake" retune (user-approved) — see the UNITS/LUX data.
 *
 * Post-3.5 polish drop: HQ Orders (8-step onboarding quest chain, S.quest),
 * Cold Snap (fast-tap pressure gauge -> x5 tap burst, transient), the news
 * ticker wired to the NEWS pool + live game-state lines, 5 new achievements
 * for the 3.5 systems (appended — index-mapped save array), a city chip on
 * the Empire screen's missions bar, and a double-confirm Factory Reset
 * (gated by `resetting` so the pagehide autosave can't resurrect the save).
 */
(function(){
  "use strict";

  var IMG = "assets/img/";
  var A = {
    bg:IMG+"22-background.webp", dial:IMG+"20-thermostat.webp", coin:IMG+"23-coin.webp",
    u1:IMG+"01-apprentice.webp", u2:IMG+"02-master.webp", u3:IMG+"03-Service-Van.webp",
    u4:IMG+"04-Split-AC-Install-Crew.webp", u5:IMG+"05-Ice-Machine-Service.webp",
    u6:IMG+"06-Maintenance-Contract.webp", u7:IMG+"07-vrf.webp", u8:IMG+"08-cold-storage.webp",
    u9:IMG+"09-chiller.webp", u10:IMG+"10-smart.webp",
    g1:IMG+"11-tools.webp", g2:IMG+"12-torque.webp", g3:IMG+"13-vacuum.webp",
    g4:IMG+"14-leak.webp", g5:IMG+"15-ads.webp", g6:IMG+"16-website.webp",
    g7:IMG+"17-iso.webp", g8:IMG+"18-fleet.webp", g9:IMG+"19-ai.webp",
    b1:IMG+"24-badge-bronze.webp", b2:IMG+"24-badge-silver.webp",
    b3:IMG+"24-badge-gold.webp", b4:IMG+"24-badge-diamond.webp"
  };

  // =====================================================================
  // STATE + DATA — ported verbatim from reference/chill-empire-deluxe.html
  // =====================================================================
  var S={
    money:0, runEarned:0, lifeEarned:0, clicks:0, taxesPaid:0,
    clickMult:1, globalMult:1, frost:0, prestiges:0,
    buyAmount:1, muted:false, started:Date.now(),
    boostAd:0, boostHot:0, debuff:0,
    loginStreak:0, lastClaimDate:"",
    gems:0, removeAds:false,
    // Phase 3.5 content — all persisted automatically via the S snapshot in
    // the save (older saves simply lack these keys, so these defaults hold)
    city:0,            // index into CITIES — second prestige layer
    piggy:0,           // Piggy Bank balance (5% of all earnings)
    achGemTier:0,      // how many achievement-count gem milestones were granted
    skin:"",           // equipped thermostat skin id ("" = factory look)
    skinsOwned:{},     // {skinId:1} map of purchased skins
    freeWarpDate:"",   // last date the free rewarded-ad Time Warp was used
    msDate:"",         // date the current daily missions were rolled
    quest:0,           // HQ Orders onboarding chain — index of the current order
    piggyCracked:0,    // lifetime piggy-bank cracks (achievement fodder)
    perks:{},          // {perkId:level} — permanent gem-bought perks (survive prestige AND city moves)
  };
  var DAILY_REWARDS=[2,4,6,8,10,15,30]; // Frost Coins, day 1..7 (cycles)
  var DAY7_GEMS=20;                     // day-7 check-in also pays gems

  // ---------- Phase 3.5 data ----------
  // City Expansion: a second prestige layer. Each relocation is a fresh run
  // (same reset as a company sale, no Frost gain) in exchange for a permanent
  // global multiplier and a new look. Unlocks escalate off total company sales.
  var CITIES=[
   {n:"HOMETOWN",        flag:"🏘️", mult:1,  need:0,  tint:""},
   {n:"MIAMI",           flag:"🌴", mult:3,  need:3,  tint:"saturate(1.35) hue-rotate(-18deg) brightness(1.05)"},
   {n:"DUBAI",           flag:"🏜️", mult:9,  need:6,  tint:"sepia(.45) saturate(1.5) hue-rotate(-28deg)"},
   {n:"SINGAPORE",       flag:"🌺", mult:27, need:9,  tint:"saturate(1.4) hue-rotate(45deg)"},
   {n:"ANTARCTICA BASE", flag:"🐧", mult:81, need:12, tint:"saturate(.7) hue-rotate(12deg) brightness(1.12)"},
  ];

  // Gem sinks — Time Warps grant N hours of current income instantly.
  var WARPS=[
   {h:1,  gems:30},
   {h:8,  gems:150},
   {h:24, gems:300},
  ];
  var PIGGY_RATE=0.05;       // share of every dollar earned that drops in the bank
  var PIGGY_GEM_COST=60;     // crack instantly with gems…
  var PIGGY_AD_CHAIN=3;      // …or with a rewarded-ad chain
  var ACH_GEM_TIERS=[[5,25],[10,50],[15,100],[20,150],[25,200]]; // [achievements unlocked, gems granted]

  // HQ Orders — a short onboarding quest chain for the first session(s).
  // One order visible at a time on the Empire screen; fixed cash rewards
  // (generous early game per the Phase 3c philosophy). S.quest tracks the
  // current index; past the end the card hides forever.
  var QUESTS=[
   {n:"Run 10 service calls",        c:function(){return S.clicks>=10},                          r:50},
   {n:"Hire your first Apprentice",  c:function(){return UNITS[0].owned>=1},                     r:100},
   {n:"Grow to 5 Apprentices",       c:function(){return UNITS[0].owned>=5},                     r:300},
   {n:"Install your first upgrade",  c:function(){return UPGRADES.some(function(g){return g.done})}, r:800},
   {n:"Hire a manager",              c:function(){return UNITS.some(function(u){return u.mgr})}, r:2500},
   {n:"Put a Service Van on the road",c:function(){return UNITS[2].owned>=1},                    r:6000},
   {n:"Buy your first luxury",       c:function(){return LUX.some(function(l){return l.owned})}, r:120000},
   {n:"Earn $1M lifetime",           c:function(){return S.lifeEarned>=1e6},                     r:400000},
  ];

  // Permanent perks — the long-term gem sink (longevity pass 2026-08-28).
  // Bought once (or per level), never reset by prestige/city moves.
  var PERKS=[
   {id:"overtime",  n:"OVERTIME CREW", d:"+25% ALL income / level",     gems:250, max:4},
   {id:"deepfreeze",n:"DEEP FREEZE",   d:"Offline earnings cap 4h → 8h",gems:200, max:1},
   {id:"goldpig",   n:"GOLDEN PIG",    d:"Piggy Bank fills 5% → 8%",    gems:150, max:1},
   {id:"welcome",   n:"WARM WELCOME",  d:"Offline rate 50% → 75%",      gems:300, max:1},
  ];
  function perkLv(id){return (S.perks&&S.perks[id])||0;}
  function perkMult(){return 1+0.25*perkLv("overtime");}
  function offlineCapSec(){return perkLv("deepfreeze")?28800:14400;}
  function offlineRate(){return perkLv("welcome")?0.75:0.5;}
  function piggyRate(){return perkLv("goldpig")?0.08:PIGGY_RATE;}

  // Luxury category sets — each complete set pays +5% on top of the
  // per-item bonuses; the full 12-item collection bonus (+10%) still stacks.
  var LUX_SETS=[
   {n:"VEHICLE SET",  ids:["car","boat","heli","yacht","jet"], b:5},
   {n:"PROPERTY SET", ids:["house","villa","tower","island"],  b:5},
   {n:"PRESTIGE SET", ids:["watch","airprt","space"],          b:5},
  ];
  function setDone(set){return set.ids.every(function(id){return LUX.find(function(l){return l.id===id}).owned;});}

  // Thermostat skins — pure cosmetics, a CSS filter over the dial art.
  var SKINS=[
   {id:"copper",  n:"MOLTEN COPPER", gems:80,  filter:"sepia(.6) saturate(2.2) hue-rotate(-25deg)"},
   {id:"emerald", n:"EMERALD",       gems:80,  filter:"hue-rotate(120deg) saturate(1.4)"},
   {id:"violet",  n:"ULTRAVIOLET",   gems:80,  filter:"hue-rotate(230deg) saturate(1.6)"},
   {id:"gold",    n:"24K GOLD",      gems:200, filter:"sepia(.85) saturate(2.6) hue-rotate(-12deg) brightness(1.1)"},
  ];

  var MS=[10,25,50,100,150,200,250,300,400,500,750,1000]; // 750/1000 added in the longevity pass

  var UNITS=[
   {id:"u1", img:"u1", name:"Apprentice Technician", cost:15,      inc:0.6,   g:1.13, mult:1,owned:0},
   {id:"u2", img:"u2", name:"Master Technician",     cost:150,     inc:4,     g:1.14, mult:1,owned:0},
   {id:"u3", img:"u3", name:"Service Van",           cost:1200,    inc:22,    g:1.14, mult:1,owned:0},
   {id:"u4", img:"u4", name:"Split AC Install Crew", cost:8000,    inc:110,   g:1.145,mult:1,owned:0},
   {id:"u5", img:"u5", name:"Ice Machine Service",   cost:45000,   inc:560,   g:1.15, mult:1,owned:0},
   {id:"u6", img:"u6", name:"Maintenance Contract",  cost:250000,  inc:2800,  g:1.15, mult:1,owned:0},
   {id:"u7", img:"u7", name:"VRF Project Team",      cost:1.6e6,   inc:15000, g:1.155,mult:1,owned:0},
   // Phase 3c retune (user-approved "light brake" 2026-08-28): late-game
   // cost growth raised from 1.16/1.16/1.165 so mid/late runs hit natural
   // walls where Time Warps and the 2x booster feel valuable. Early units
   // untouched — first 15 minutes stay generous.
   {id:"u8", img:"u8", name:"Cold Storage Warehouse",cost:1e7,     inc:82000, g:1.18, mult:1,owned:0},
   {id:"u9", img:"u9", name:"Industrial Chiller",    cost:7e7,     inc:450000,g:1.185,mult:1,owned:0},
   {id:"u10",img:"u10",name:"Smart Building Automation",cost:5e8,  inc:2.6e6, g:1.19, mult:1,owned:0},
  ];

  // Upgrade rebalance (user-requested 2026-08-28: "çok hızlı büyüyor"):
  // the old ×2/×3/×4 multiplier upgrades compounded explosively across the
  // Mk II–IV tiers (up to ×81 from a single card line). Now every regular
  // upgrade grants a flat +pct% to ALL income (range 3–20%, additive with
  // each other), and one legendary one-off — the Quantum Cryo Core — is
  // the only big multiplier left (×10, priced as a late-run trophy).
  var UPGRADES=[
   {id:"g1",img:"g1",name:"New Hand Tools",        d:"ALL income +3%.",  cost:400,    done:false,pct:3},
   {id:"g2",img:"g2",name:"Torque Wrench Set",     d:"ALL income +5%.",  cost:6000,   done:false,pct:5},
   {id:"g3",img:"g3",name:"Two-Stage Vacuum Pump", d:"ALL income +6%.",  cost:20000,  done:false,pct:6},
   {id:"g4",img:"g4",name:"Leak Detector",         d:"ALL income +8%.",  cost:120000, done:false,pct:8},
   {id:"g5",img:"g5",name:"Online Ads",            d:"ALL income +10%.", cost:600000, done:false,pct:10},
   {id:"g6",img:"g6",name:"Company Website",       d:"ALL income +12%.", cost:4e6,    done:false,pct:12},
   {id:"g7",img:"g7",name:"ISO 9001 Certification",d:"ALL income +15%.", cost:2.5e7,  done:false,pct:15},
   {id:"g8",img:"g8",name:"Fleet Tracking System", d:"ALL income +18%.", cost:1.5e8,  done:false,pct:18},
   {id:"g9",img:"g9",name:"AI Fault Prediction",   d:"ALL income +20%.", cost:1e9,    done:false,pct:20},
  ];
  // Repeatable upgrade tiers — Mk II/III/IV, same effect stacked again,
  // gated behind the previous tier. Costs per CLAUDE.md: 50x / 2500x / 125000x base.
  (function addRepeatTiers(){
    var TIERS=[["Mk II",50],["Mk III",2500],["Mk IV",125000]];
    var base=UPGRADES.slice();
    base.forEach(function(g0){
      var prevId=g0.id;
      TIERS.forEach(function(t,ti){
        var label=t[0], mult=t[1];
        var id=g0.id+"_mk"+(ti+2);
        var requires=prevId;
        UPGRADES.push({
          id:id, img:g0.img, name:g0.name+" "+label, d:g0.d,
          cost:g0.cost*mult, done:false, requires:requires, pct:g0.pct
        });
        prevId=id;
      });
    });
  })();
  // The one legendary multiplier — a late-run trophy purchase. Resets on
  // prestige like every upgrade, so it's a goal to rebuild toward each run.
  UPGRADES.push({
    id:"mega1", img:"dial", name:"Quantum Cryo Core",
    d:"ALL income ×10. One of a kind.", cost:1e13, done:false, pct:0, mega:10
  });

  // [lifetime-earned threshold, title, badge art key, optional CSS filter]
  // — the last two ranks (longevity pass) reuse the diamond badge tinted.
  var RANKS=[
   [0,    "NEIGHBORHOOD CREW","b1",""],
   [5e6,  "CITYWIDE BRAND","b2",""],
   [1e9,  "NATIONAL CHAIN","b3",""],
   [5e11, "EMPEROR OF COLD","b4",""],
   [5e14, "GALACTIC CHILL","b4","hue-rotate(90deg) saturate(1.3)"],
   [5e17, "COSMIC COLD BARON","b4","hue-rotate(210deg) saturate(1.5)"],
  ];

  var MGRS=["Tommy the Rookie","Big Lou","Vanessa Vans","Crew Chief Sal","Icy Mike","Clipboard Carol","VRF Vince","Frosty Fatima","Chief Chillers","Dr. Cloud"];

  var LUX=[
   {id:"watch", n:"Gold Watch",       b:1, cost:5e4},
   {id:"car",   n:"Sports Car",       b:2, cost:5e5},
   {id:"house", n:"Family House",     b:3, cost:5e6},
   {id:"boat",  n:"Speed Boat",       b:4, cost:5e7},
   {id:"villa", n:"Beach Villa",      b:5, cost:5e8},
   // Phase 3c retune: Helicopter onward doubled (was 5e9..5e15) — late
   // luxuries are the long-tail money sink, priced to create wall moments.
   {id:"heli",  n:"Helicopter",       b:6, cost:1e10},
   {id:"yacht", n:"Mega Yacht",       b:8, cost:1e11},
   {id:"jet",   n:"Private Jet",      b:10,cost:1e12},
   {id:"tower", n:"HQ Skyscraper",    b:12,cost:1e13},
   {id:"airprt",n:"Private Airport",  b:15,cost:1e14},
   {id:"island",n:"Private Island",   b:20,cost:1e15},
   {id:"space", n:"Space Cooler One", b:25,cost:1e16},
  ];

  var ACH=[
   {id:"a1", n:"First Tap",        pin:"1ST", c:function(){return S.clicks>=1}},
   {id:"a2", n:"100 Taps",         pin:"100", c:function(){return S.clicks>=100}},
   {id:"a3", n:"1,000 Taps",       pin:"1K",  c:function(){return S.clicks>=1000}},
   {id:"a4", n:"First $1K",        pin:"$1K", c:function(){return S.lifeEarned>=1e3}},
   {id:"a5", n:"Millionaire",      pin:"$1M", c:function(){return S.lifeEarned>=1e6}},
   {id:"a6", n:"Billionaire",      pin:"$1B", c:function(){return S.lifeEarned>=1e9}},
   {id:"a7", n:"Trillionaire",     pin:"$1T", c:function(){return S.lifeEarned>=1e12}},
   {id:"a8", n:"Ice Mogul",        pin:"ICE", c:function(){return UNITS[4].owned>=25}},
   {id:"a9", n:"Full Portfolio",   pin:"ALL", c:function(){return UNITS.every(function(u){return u.owned>0})}},
   {id:"a10",n:"HR Department",    pin:"MGR", c:function(){return UNITS.filter(function(u){return u.mgr}).length>=5}},
   {id:"a11",n:"First Sale",       pin:"SLD", c:function(){return S.prestiges>=1}},
   {id:"a12",n:"Serial Seller",    pin:"x3",  c:function(){return S.prestiges>=3}},
   {id:"a13",n:"Taxpayer",         pin:"TAX", c:function(){return S.taxesPaid>=1e5}},
   {id:"a14",n:"Big Spender",      pin:"LX3", c:function(){return LUX.filter(function(l){return l.owned}).length>=3}},
   {id:"a15",n:"Living the Dream", pin:"LX8", c:function(){return LUX.filter(function(l){return l.owned}).length>=8}},
   // Phase 3.5 systems — appended AFTER the originals: the save stores
   // achievements as a 0/1 array by index, so new ones must only ever be
   // added at the end (older saves simply leave them locked).
   {id:"a16",n:"New Horizons",     pin:"CTY", c:function(){return S.city>=1}},
   {id:"a17",n:"World Tour",       pin:"WLD", c:function(){return S.city>=4}},
   {id:"a18",n:"Gem Hoarder",      pin:"GEM", c:function(){return S.gems>=250}},
   {id:"a19",n:"Piggy Buster",     pin:"PIG", c:function(){return S.piggyCracked>=1}},
   {id:"a20",n:"Dressed to Chill", pin:"FIT", c:function(){return Object.keys(S.skinsOwned||{}).length>=1}},
   // Longevity pass (2026-08-28) — long-horizon goals. Append-only, as always.
   {id:"a21",n:"Tap Machine",      pin:"10K", c:function(){return S.clicks>=10000}},
   {id:"a22",n:"Serial Empire",    pin:"x10", c:function(){return S.prestiges>=10}},
   {id:"a23",n:"Full Wardrobe",    pin:"4FT", c:function(){return Object.keys(S.skinsOwned||{}).length>=4}},
   {id:"a24",n:"Army of Cold",     pin:"200", c:function(){return UNITS.some(function(u){return u.owned>=200})}},
   {id:"a25",n:"Perk Collector",   pin:"PRK", c:function(){return PERKS.every(function(p){return perkLv(p.id)>=1})}},
  ];
  ACH.forEach(function(a){a.got=false;});
  LUX.forEach(function(l){l.owned=false;});
  UNITS.forEach(function(u){u.mgr=false;});

  var MISSIONS=[];
  var msBase={clicks:0,owned:0,run:0};
  function ownedTotal(){return UNITS.reduce(function(a,u){return a+u.owned},0);}
  function missionPool(){
    return [
      {icon:"👆",n:"Tap 250 service calls",  goal:250, cur:function(){return S.clicks-msBase.clicks}, r:function(){return Math.max(500,totalIps()*60)}, rl:"60s income"},
      {icon:"🧰",n:"Own 15 more assets",      goal:15,  cur:function(){return ownedTotal()-msBase.owned}, r:function(){return Math.max(1000,totalIps()*90)}, rl:"90s income"},
      {icon:"💵",n:"Earn cash this run",      goal:Math.max(1000,Math.floor(totalIps()*240)||1000), cur:function(){return S.runEarned-msBase.run}, r:function(){return Math.max(800,totalIps()*75)}, rl:"75s income"},
    ];
  }
  function rollMissions(){
    var pool=missionPool();
    msBase={clicks:S.clicks,owned:ownedTotal(),run:S.runEarned};
    MISSIONS=pool.map(function(m){return Object.assign({},m,{done:false,claimed:false});});
    S.msDate=todayStr(); // missions are daily — a new calendar day rerolls them fresh
  }
  // Restores the exact missions + progress baseline from a save instead of
  // rerolling fresh ones, so progress survives an app relaunch (missions
  // used to silently reset to 0 every cold boot even though the underlying
  // stats they track — S.clicks etc. — persisted fine).
  function restoreMissions(saved){
    if(!saved||!saved.items||saved.items.length!==3){ rollMissions(); return; }
    msBase=saved.base||{clicks:0,owned:0,run:0};
    var pool=missionPool();
    MISSIONS=pool.map(function(m,i){
      var s=saved.items[i]||{};
      return Object.assign({},m,{
        goal: typeof s.goal==="number" ? s.goal : m.goal,
        done: !!s.done, claimed: !!s.claimed
      });
    });
  }

  var NEWS=[
   "HEATWAVE WARNING: AC demand hits record highs across the metro…",
   "Local pigeon builds nest in rooftop condenser — technician negotiates peace…",
   "Copper prices rise: line sets now shinier AND pricier…",
   "City proclaims official 'Hug Your HVAC Tech Day'…",
   "Rumor: penguins spotted near the new cold storage warehouse…",
   "Smart thermostat achieves self-awareness, demands vacation days…",
   "Study finds 9/10 compressors purr when properly torqued…",
   "Downtown tower saves millions with VRF retrofit, throws pizza party…",
   "Ice machine jackpot: bar owner finds perfectly clear cube, frames it…",
  ];

  // ---------- helpers (verbatim) ----------
  function fmt(n){
    if(!isFinite(n))return"$∞";
    if(n<1000)return"$"+(Math.floor(n*10)/10).toLocaleString("en-US");
    var u=[["Qi",1e18],["Qa",1e15],["T",1e12],["B",1e9],["M",1e6],["K",1e3]];
    for(var i=0;i<u.length;i++){var s=u[i][0],v=u[i][1];if(n>=v)return"$"+(n/v).toLocaleString("en-US",{maximumFractionDigits:2})+s;}
  }
  function msMult(o){var m=1;MS.forEach(function(t){if(o>=t)m*=2;});return m;}
  function nextMs(o){for(var i=0;i<MS.length;i++)if(o<MS[i])return MS[i];return null;}
  function frostMult(){return 1+S.frost*0.05;}
  function luxMult(){
    var sum=LUX.reduce(function(a,l){return a+(l.owned?l.b:0)},0);
    var setBonus=LUX.every(function(l){return l.owned})?10:0;
    LUX_SETS.forEach(function(s){ if(setDone(s)) setBonus+=s.b; });
    return 1+(sum+setBonus)/100;
  }
  function achMult(){return 1+ACH.filter(function(a){return a.got}).length*0.02;}
  // Upgrades: flat +pct% each (additive), then the rare mega multipliers.
  function upgMult(){
    var pct=0,mega=1;
    UPGRADES.forEach(function(g){ if(g.done){ pct+=(g.pct||0); if(g.mega)mega*=g.mega; } });
    return (1+pct/100)*mega;
  }
  function netWorth(){return S.money+LUX.reduce(function(a,l){return a+(l.owned?l.cost:0)},0);}
  function weekendActive(){var d=new Date().getDay();return d===0||d===6;}
  function boostMult(){
    var m=1,now=Date.now();
    if(now<S.boostAd)m*=2;
    if(now<S.boostHot)m*=3;
    if(weekendActive())m*=2; // Heatwave Weekend — Sat/Sun, device date
    if(now<S.debuff)m*=0.5;
    return m;
  }
  function cityMult(){return (CITIES[S.city]||CITIES[0]).mult;}
  function unitIncome(u){return u.inc*u.mult*(u.mgr?2:1)*msMult(u.owned)*u.owned*S.globalMult*upgMult()*perkMult()*frostMult()*luxMult()*achMult()*cityMult()*boostMult();}
  function totalIps(){return UNITS.reduce(function(a,u){return a+unitIncome(u)},0);}
  // Cold Snap: fast tapping charges a pressure gauge; full gauge = x5 taps
  // for a burst. Transient by design (not saved) — it's an active-play toy.
  var FRENZY={CHARGE_MAX:40, DECAY_PER_TICK:0.18, DURATION_MS:8000, MULT:5};
  var frenzyCharge=0, frenzyUntil=0;
  function frenzyActive(){return Date.now()<frenzyUntil;}
  function frenzyTap(){
    if(frenzyActive())return;
    frenzyCharge+=1;
    if(frenzyCharge>=FRENZY.CHARGE_MAX){
      frenzyCharge=0;frenzyUntil=Date.now()+FRENZY.DURATION_MS;
      toast("❄️⚡ COLD SNAP! Taps ×"+FRENZY.MULT+" — go go go!");
      beep(1100,.2,"sawtooth",.07);haptic('MEDIUM');
    }
  }
  function clickValue(){return (1*S.clickMult + totalIps()*0.02)*upgMult()*perkMult()*frostMult()*luxMult()*achMult()*cityMult()*boostMult()*(frenzyActive()?FRENZY.MULT:1);}
  function unitCost(u,k){var c=0,b=u.cost*Math.pow(u.g,u.owned);for(var i=0;i<k;i++){c+=b;b*=u.g;}return c;}
  function maxBuy(u){var k=0,b=u.cost*Math.pow(u.g,u.owned),m=S.money;while(m>=b&&k<500){m-=b;b*=u.g;k++;}return k;}
  function earn(v){S.money+=v;S.runEarned+=v;S.lifeEarned+=v;S.piggy+=v*piggyRate();}
  function mgrCost(u){return u.cost*40;}
  // Each sale raises the bar for the next one: 10M, then ×100 per prior sale (10M, 1B, 100B, 10T...)
  function prestThreshold(){return 1e7*Math.pow(100,S.prestiges);}
  function prestGain(){return Math.floor(Math.pow(S.runEarned/prestThreshold(),0.5));}

  // ---------- sound (tiny synth, verbatim) ----------
  var AC=null;
  function beep(f,d,type,g){
    d=d||0.06;type=type||"square";g=g||0.04;
    if(S.muted)return;
    var pm=platformHook('isAudioMuted'); // host environment (e.g. Playables) mute overrides
    if(pm&&pm())return;
    try{
      AC=AC||new(window.AudioContext||window.webkitAudioContext)();
      var o=AC.createOscillator(),v=AC.createGain();
      o.type=type;o.frequency.value=f;v.gain.value=g;
      o.connect(v);v.connect(AC.destination);
      o.start();v.gain.exponentialRampToValueAtTime(0.001,AC.currentTime+d);
      o.stop(AC.currentTime+d);
    }catch(e){}
  }

  // =====================================================================
  // TABS
  // =====================================================================
  var TABS = [
    {id:'empire',   label:'EMPIRE'},
    {id:'upgrades', label:'UPGRADES'},
    {id:'shop',     label:'SHOP'},
    {id:'more',     label:'MORE'}
  ];
  function buildTabBar(activeId){
    var frag = document.createDocumentFragment();
    TABS.forEach(function(t){
      var btn = document.createElement('button');
      btn.className = 'tab-btn' + (t.id === activeId ? ' is-active' : '');
      btn.style.border = 'none'; btn.style.background = 'none';
      btn.innerHTML =
        '<span class="tab-btn__switch"><span class="tab-btn__rocker"></span></span>' +
        '<span class="tab-btn__label">' + t.label + '</span>';
      btn.addEventListener('click', function(){ beep(440,.03); showScreen(t.id); });
      frag.appendChild(btn);
    });
    return frag;
  }
  function renderTabBars(){
    document.querySelectorAll('[data-tabbar]').forEach(function(nav){
      var screenId = nav.closest('.screen').dataset.screen;
      nav.innerHTML = '';
      nav.appendChild(buildTabBar(screenId));
    });
  }
  function showScreen(id){
    document.querySelectorAll('.screen').forEach(function(s){
      s.classList.toggle('is-active', s.dataset.screen === id);
    });
    renderTabBars();
  }

  // =====================================================================
  // TOAST / MODAL
  // =====================================================================
  var toastEl, toastT;
  function toast(m){
    if(!toastEl) toastEl = document.getElementById('toast');
    toastEl.textContent = m;
    toastEl.classList.add('is-show');
    clearTimeout(toastT);
    toastT = setTimeout(function(){ toastEl.classList.remove('is-show'); }, 2800);
  }
  function openModal(html){
    document.getElementById('modal-box').innerHTML = html;
    document.getElementById('modal').classList.add('is-open');
  }
  function closeModal(){
    document.getElementById('modal').classList.remove('is-open');
  }

  // =====================================================================
  // LUXURY GLYPHS (design's engraved line-glyph stand-ins — 2c)
  // =====================================================================
  // Real emoji renders far more vividly/recognizably at small sizes than a
  // hand-drawn line icon — matches the original prototype's own choice.
  var LUX_GLYPHS = {
    watch:"⌚", car:"🚗", house:"🏠", boat:"🛥️", villa:"🏖️", heli:"🚁",
    yacht:"🛳️", jet:"✈️", tower:"🏙️", airprt:"🛫", island:"🏝️", space:"🚀"
  };

  // =====================================================================
  // BUILD (create the persistent DOM nodes once)
  // =====================================================================
  function buildUnits(){
    var list = document.getElementById('asset-list');
    list.innerHTML = UNITS.map(function(u){
      return (
        '<div class="asset-card" id="unit-'+u.id+'">' +
          '<div class="asset-card__pipe"></div>' +
          '<div class="asset-card__sheen"></div>' +
          '<i class="rivet sm" style="top:4px;right:4px"></i>' +
          '<i class="rivet sm" style="bottom:4px;right:4px"></i>' +
          '<div class="asset-card__portrait"><div class="asset-card__portrait-inner"><img src="'+A[u.img]+'" alt="'+u.name+'"></div></div>' +
          '<div class="asset-card__body">' +
            '<div class="asset-card__title-row"><span class="asset-card__name">'+u.name+'</span><span class="asset-card__rate" id="inc-'+u.id+'"></span></div>' +
            '<div class="asset-card__prog-row"><div class="tube"><div class="tube__fill" id="ms-'+u.id+'" style="width:0%"></div></div><div class="gauge-dot"><i></i></div><span class="asset-card__count" id="own-'+u.id+'">×0</span></div>' +
            '<button class="plaque plaque--empty" id="mgr-'+u.id+'"></button>' +
          '</div>' +
          '<button class="keycap" id="buy-'+u.id+'"></button>' +
        '</div>'
      );
    }).join('');
    UNITS.forEach(function(u){
      document.getElementById('buy-'+u.id).addEventListener('click', function(){ buyUnit(u); });
      document.getElementById('mgr-'+u.id).addEventListener('click', function(){ hireMgr(u); });
    });
  }

  function buildUpgrades(){
    var grid = document.getElementById('upgrades-grid');
    grid.innerHTML = UPGRADES.map(function(g){
      return (
        '<div class="part-card" id="upg-'+g.id+'">' +
          '<div class="part-card__hook"></div>' +
          '<div class="part-card__tag" id="tag-'+g.id+'"></div>' +
          '<div class="part-card__sheen"></div>' +
          '<div class="part-card__img-wrap"><img src="'+A[g.img]+'" alt="'+g.name+'"></div>' +
          '<div class="part-card__name">'+g.name+'</div>' +
          '<div class="part-card__effect">'+g.d+'</div>' +
          '<button class="part-card__btn" id="btn-'+g.id+'"></button>' +
        '</div>'
      );
    }).join('');
    UPGRADES.forEach(function(g){
      document.getElementById('upg-'+g.id).addEventListener('click', function(){ buyUpgrade(g); });
    });
  }

  function buildShowroom(){
    var grid = document.getElementById('showroom-grid');
    grid.innerHTML = LUX.map(function(l){
      return (
        '<div class="lux-item" id="lux-'+l.id+'">' +
          '<div class="lux-item__spot"></div>' +
          '<div class="lux-item__glyph">'+LUX_GLYPHS[l.id]+'</div>' +
          '<div class="lux-item__pedestal"></div>' +
          '<div class="lux-item__name">'+l.n+'</div>' +
          '<div class="lux-item__price" id="price-'+l.id+'"></div>' +
        '</div>'
      );
    }).join('');
    LUX.forEach(function(l){
      document.getElementById('lux-'+l.id).addEventListener('click', function(){
        if(l.owned||S.money<l.cost)return;
        var setsBefore=LUX_SETS.filter(setDone).length;
        S.money-=l.cost;l.owned=true;
        toast("🛒 "+l.n+" purchased! +"+l.b+"% income forever");
        beep(820,.15,"triangle",.07);
        var newSet=LUX_SETS.filter(setDone).length>setsBefore ? LUX_SETS.find(function(s){return setDone(s)&&s.ids.indexOf(l.id)>=0;}) : null;
        if(newSet){
          setTimeout(function(){toast("✨ "+newSet.n+" COMPLETE! +"+newSet.b+"% income, forever.");beep(940,.2,"sawtooth",.07);},1200);
        }
        if(LUX.every(function(x){return x.owned})){
          setTimeout(function(){toast("🏆 FULL COLLECTION! +10% income, forever.");beep(1000,.25,"sawtooth",.08);},newSet?2400:1200);
        }
        render();
      });
    });
  }

  function buildPins(){
    var grid = document.getElementById('pins-grid');
    grid.innerHTML = ACH.map(function(a){
      return (
        '<div class="pin locked" id="pin-'+a.id+'">' +
          '<div class="pin__badge" style="background:radial-gradient(circle at 35% 30%,#cdd9e2,#5a6a78 70%)"><i class="rivet sm"></i>'+a.pin+'</div>' +
          '<div class="pin__name">'+a.n.toUpperCase()+'</div>' +
        '</div>'
      );
    }).join('');
  }

  // ---------- daily check-in streak ----------
  function todayStr(){ return new Date().toISOString().slice(0,10); }
  function yesterdayStr(){ var d=new Date(); d.setDate(d.getDate()-1); return d.toISOString().slice(0,10); }
  function dailyState(){
    var claimedToday = S.lastClaimDate===todayStr();
    var nextDay = claimedToday ? S.loginStreak : (S.lastClaimDate===yesterdayStr() ? (S.loginStreak%7)+1 : 1);
    return {claimedToday:claimedToday, nextDay:nextDay};
  }
  function buildDailyDays(){
    var el=document.getElementById('daily-days');
    el.innerHTML = DAILY_REWARDS.map(function(r,i){
      return '<div class="daily-card__day" id="daily-day-'+(i+1)+'"><div class="daily-card__day-n">D'+(i+1)+'</div><div class="daily-card__day-r">+'+r+'</div></div>';
    }).join('');
  }
  function renderDaily(){
    var st=dailyState();
    for(var i=1;i<=7;i++){
      var el=document.getElementById('daily-day-'+i);
      el.classList.toggle('is-claimed', st.claimedToday && i===S.loginStreak);
      el.classList.toggle('is-today', !st.claimedToday && i===st.nextDay);
    }
    document.getElementById('daily-streak-label').textContent = st.claimedToday ? ("DAY "+S.loginStreak+" ✓") : ("DAY "+st.nextDay);
    var btn=document.getElementById('btn-daily-claim');
    btn.textContent = st.claimedToday ? "COME BACK TOMORROW" : ("CLAIM +"+DAILY_REWARDS[st.nextDay-1]+" ❄️");
    btn.disabled = st.claimedToday;
  }
  function claimDaily(){
    var st=dailyState();
    if(st.claimedToday) return;
    S.loginStreak=st.nextDay; S.lastClaimDate=todayStr(); S.frost+=DAILY_REWARDS[st.nextDay-1];
    if(st.nextDay===7){
      S.gems+=DAY7_GEMS;
      toast("❄️ Day 7 streak! +"+DAILY_REWARDS[6]+" Frost Coins AND 💎 "+DAY7_GEMS+" Gems!");
    }else
    toast("❄️ Day "+st.nextDay+" check-in: +"+DAILY_REWARDS[st.nextDay-1]+" Frost Coins!");
    beep(760,.15,"triangle",.06);
    renderDaily();render();autoSave();
  }

  // =====================================================================
  // PHASE 3.5 — CITY EXPANSION / GEM VAULT / PIGGY BANK
  // =====================================================================
  function nextCity(){return S.city+1<CITIES.length ? CITIES[S.city+1] : null;}
  function applyCityLook(){
    var bg=document.getElementById('empire-bg');
    if(bg) bg.style.filter=(CITIES[S.city]||CITIES[0]).tint;
  }
  function relocateReset(){
    // Fresh run, same shape as a company sale — but no Frost payout; the
    // reward is the city's permanent global multiplier instead.
    S.money=0;S.runEarned=0;S.clickMult=1;S.globalMult=1;
    S.boostAd=0;S.boostHot=0;S.debuff=0;
    UNITS.forEach(function(u){u.owned=0;u.mult=1;u.mgr=false;});
    UPGRADES.forEach(function(x){x.done=false;});
  }
  function doRelocate(){
    var nc=nextCity();
    if(!nc)return;
    if(S.prestiges<nc.need){toast("🏙️ Sell the company "+nc.need+" times to unlock "+nc.n+".");return;}
    openModal(
      '<div class="modal-card__title">'+nc.flag+' Relocate to '+nc.n+'?</div>'+
      '<div class="modal-card__desc">A brand-new market: cash, assets and upgrades reset &mdash; but ALL income is '+
      '<b style="color:var(--c-premium)">&times;'+nc.mult+' forever</b> (Frost Coins stay).</div>'+
      '<div class="modal-card__row">'+
        '<button class="bigbtn bigbtn--cy" id="mcityno">STAY HOME</button>'+
        '<button class="bigbtn bigbtn--am" id="mcityyes">MOVE OUT '+nc.flag+'</button>'+
      '</div>'
    );
    document.getElementById('mcityno').onclick=closeModal;
    document.getElementById('mcityyes').onclick=function(){
      S.city++;relocateReset();closeModal();applyCityLook();
      toast(nc.flag+" Welcome to "+nc.n+"! All income ×"+nc.mult+", forever.");
      beep(840,.25,"sawtooth",.06);render();autoSave();
    };
  }
  function renderCity(){
    var card=document.getElementById('city-card');
    var nc=nextCity();
    // hidden until the second prestige layer is in reach (or already used)
    var show = S.city>0 || S.prestiges>=1;
    card.style.display = show ? '' : 'none';
    if(!show)return;
    var here=CITIES[S.city];
    document.getElementById('city-desc').textContent = nc
      ? "HQ: "+here.flag+" "+here.n+" (income ×"+here.mult+"). Next stop "+nc.flag+" "+nc.n+" — a fresh run for a permanent ×"+nc.mult+"."
      : "HQ: "+here.flag+" "+here.n+" (income ×"+here.mult+"). You've conquered every market on Earth.";
    var st=document.getElementById('city-status');
    var btn=document.getElementById('btn-relocate');
    if(!nc){ st.textContent="🌍 WORLD DOMINATION"; btn.disabled=true; btn.style.opacity='.5'; }
    else if(S.prestiges>=nc.need){ st.textContent=nc.flag+" "+nc.n+" UNLOCKED — ×"+nc.mult; btn.disabled=false; btn.style.opacity='1'; }
    else { st.textContent="SELL "+S.prestiges+"/"+nc.need+" TIMES FOR "+nc.flag+" "+nc.n; btn.disabled=true; btn.style.opacity='.5'; }
  }

  // ---------- Gem Vault: Time Warps + skins (the gem sinks) ----------
  function skinFilter(){
    var sk=SKINS.find(function(s){return s.id===S.skin;});
    return sk?sk.filter:"";
  }
  function doWarp(w){
    if(S.gems<w.gems){toast("💎 Not enough gems — earn them from achievements and day-7 check-ins!");return;}
    if(totalIps()<=0){toast("🧰 Hire a crew first — a Time Warp pays out your income per second.");return;}
    var payout=totalIps()*3600*w.h;
    S.gems-=w.gems;earn(payout);
    toast("⏩ Time Warp! +"+w.h+"h of income: "+fmt(payout));
    beep(980,.2,"triangle",.07);render();autoSave();
  }
  function doFreeWarp(){
    if(S.freeWarpDate===todayStr()){toast("⏩ Free warp already used today — come back tomorrow!");return;}
    if(totalIps()<=0){toast("🧰 Hire a crew first — a Time Warp pays out your income per second.");return;}
    playAd(function(){
      S.freeWarpDate=todayStr();
      var payout=totalIps()*3600;
      earn(payout);
      toast("⏩ FREE 1h Time Warp! +"+fmt(payout));
      beep(980,.2,"triangle",.07);render();autoSave();
    });
  }
  function tapSkin(sk){
    if(S.skinsOwned[sk.id]){
      S.skin = S.skin===sk.id ? "" : sk.id; // tap again to go back to factory look
      beep(440,.05);render();autoSave();return;
    }
    if(S.gems<sk.gems){toast("💎 "+sk.n+" costs "+sk.gems+" gems.");return;}
    S.gems-=sk.gems;S.skinsOwned[sk.id]=1;S.skin=sk.id;
    toast("🎨 "+sk.n+" equipped on the thermostat!");
    beep(820,.15,"triangle",.07);render();autoSave();
  }
  function buyPerk(p){
    var lv=perkLv(p.id);
    if(lv>=p.max)return;
    if(S.gems<p.gems){toast("💎 "+p.n+" costs "+p.gems+" gems — keep earning!");return;}
    S.gems-=p.gems;S.perks[p.id]=lv+1;
    toast("🛠️ "+p.n+(p.max>1?" Lv."+(lv+1):"")+" installed — permanent, survives everything!");
    beep(880,.18,"triangle",.07);render();autoSave();
  }
  function buildVault(){
    document.getElementById('perks-row').innerHTML = PERKS.map(function(p){
      return '<button class="perk-btn" id="perk-'+p.id+'">'+
        '<span class="perk-btn__name">'+p.n+'</span>'+
        '<span class="perk-btn__desc">'+p.d+'</span>'+
        '<span class="perk-btn__cost" id="perkcost-'+p.id+'"></span>'+
      '</button>';
    }).join('');
    PERKS.forEach(function(p){
      document.getElementById('perk-'+p.id).addEventListener('click',function(){buyPerk(p);});
    });
    document.getElementById('warp-row').innerHTML = WARPS.map(function(w,i){
      return '<button class="warp-btn" id="warp-'+i+'"><span class="warp-btn__h">⏩ '+w.h+'H</span><span class="warp-btn__cost">💎 '+w.gems+'</span></button>';
    }).join('');
    WARPS.forEach(function(w,i){
      document.getElementById('warp-'+i).addEventListener('click',function(){doWarp(w);});
    });
    document.getElementById('skins-row').innerHTML = SKINS.map(function(sk){
      return '<button class="skin-swatch" id="skin-'+sk.id+'">'+
        '<img src="'+A.dial+'" alt="'+sk.n+'" style="filter:'+sk.filter+'">'+
        '<span class="skin-swatch__name">'+sk.n+'</span>'+
        '<span class="skin-swatch__cost" id="skincost-'+sk.id+'">💎 '+sk.gems+'</span>'+
      '</button>';
    }).join('');
    SKINS.forEach(function(sk){
      document.getElementById('skin-'+sk.id).addEventListener('click',function(){tapSkin(sk);});
    });
  }
  function renderVault(){
    document.getElementById('vault-gems').textContent="💎 "+S.gems.toLocaleString("en-US");
    WARPS.forEach(function(w,i){
      var b=document.getElementById('warp-'+i);
      b.disabled=S.gems<w.gems;
      b.classList.toggle('is-off',S.gems<w.gems);
    });
    var fw=document.getElementById('btn-free-warp');
    var usedToday=S.freeWarpDate===todayStr();
    fw.textContent=usedToday?"⏩ FREE WARP — BACK TOMORROW":"📺 FREE 1H TIME WARP";
    fw.disabled=usedToday;
    SKINS.forEach(function(sk){
      var el=document.getElementById('skin-'+sk.id);
      el.classList.toggle('is-owned',!!S.skinsOwned[sk.id]);
      el.classList.toggle('is-active',S.skin===sk.id);
      document.getElementById('skincost-'+sk.id).textContent =
        S.skin===sk.id ? "EQUIPPED" : (S.skinsOwned[sk.id] ? "OWNED" : "💎 "+sk.gems);
    });
    var dialImg=document.querySelector('#btn-tap img');
    if(dialImg)dialImg.style.filter=skinFilter();
    PERKS.forEach(function(p){
      var el=document.getElementById('perk-'+p.id);
      var lv=perkLv(p.id);
      var maxed=lv>=p.max;
      el.classList.toggle('is-maxed',maxed);
      el.classList.toggle('is-off',!maxed&&S.gems<p.gems);
      document.getElementById('perkcost-'+p.id).textContent =
        maxed ? (p.max>1?"MAX LV "+lv:"OWNED")
              : (p.max>1&&lv>0?"LV "+lv+"/"+p.max+" · 💎 "+p.gems:"💎 "+p.gems);
    });
  }

  // ---------- HQ Orders (onboarding quest chain) ----------
  function renderQuest(){
    var card=document.getElementById('hq-order');
    var q=QUESTS[S.quest];
    card.style.display = q ? '' : 'none';
    if(!q)return;
    var ready=q.c();
    card.classList.toggle('is-ready',ready);
    document.getElementById('hq-text').textContent=q.n;
    document.getElementById('hq-reward').textContent = ready ? "COLLECT "+fmt(q.r) : "+"+fmt(q.r);
  }
  function claimQuest(){
    var q=QUESTS[S.quest];
    if(!q||!q.c())return;
    earn(q.r);S.quest++;
    toast("📋 HQ Order complete! +"+fmt(q.r)+(QUESTS[S.quest]?" — next: "+QUESTS[S.quest].n:" — that's the whole stack, boss!"));
    beep(880,.15,"triangle",.07);haptic('MEDIUM');
    render();autoSave();
  }

  // ---------- live news ticker ----------
  // The NEWS pool existed since the prototype but the Phase-0 rebuild left
  // the ticker as static markup — this wires it back up, plus a few lines
  // that react to actual game state.
  function tickerLines(){
    var pool=NEWS.slice();
    if(S.city>0) pool.push("CHILL EMPIRE HQ NOW IN "+CITIES[S.city].n+" — ALL INCOME ×"+CITIES[S.city].mult+"…");
    if(weekendActive()) pool.push("HEATWAVE WEEKEND: DISPATCH REPORTS DOUBLE DEMAND ALL WEEKEND…");
    if(S.prestiges>0) pool.push("BUSINESS DESK: SERIAL FOUNDER SELLS COMPANY #"+S.prestiges+", STARTS OVER ANYWAY…");
    var picks=[];
    for(var i=0;i<3&&pool.length;i++){picks.push(pool.splice(Math.floor(Math.random()*pool.length),1)[0]);}
    return "··· "+picks.join(" ··· ").toUpperCase()+" ···";
  }
  function updateTicker(){
    var line=tickerLines();
    document.querySelectorAll('.ticker__track span').forEach(function(sp){sp.textContent=line;});
  }

  // ---------- Piggy Bank ----------
  var piggyAdsLeft=PIGGY_AD_CHAIN;
  function crackPiggy(){
    var p=Math.floor(S.piggy);
    // paid out directly (not via earn()) so the payout doesn't refill 5% of itself
    S.money+=p;S.runEarned+=p;S.lifeEarned+=p;S.piggy=0;S.piggyCracked++;piggyAdsLeft=PIGGY_AD_CHAIN;
    toast("🐷💥 Piggy Bank cracked! +"+fmt(p));
    beep(700,.2,"triangle",.08);render();autoSave();
  }
  function renderPiggy(){
    var card=document.getElementById('piggy-card');
    var show = rankIdx>=1 || S.piggy>=1000; // unlocks around the CITYWIDE BRAND rank
    card.style.display = show ? '' : 'none';
    if(!show)return;
    document.getElementById('piggy-amount').textContent=fmt(S.piggy);
    document.getElementById('piggy-note').textContent=Math.round(piggyRate()*100)+"% of everything you earn drops in here — even across company sales. Crack it open to collect the lot.";
    var gb=document.getElementById('btn-piggy-gems');
    gb.textContent="💎 "+PIGGY_GEM_COST+" — CRACK IT";
    gb.disabled=S.gems<PIGGY_GEM_COST||S.piggy<1;
    var ab=document.getElementById('btn-piggy-ads');
    ab.textContent="📺 WATCH "+piggyAdsLeft+(piggyAdsLeft===1?" AD":" ADS");
    ab.disabled=S.piggy<1;
  }

  // =====================================================================
  // ACTIONS
  // =====================================================================
  function buyUnit(u){
    var k=S.buyAmount==="MAX"?Math.max(1,maxBuy(u)):S.buyAmount;
    var c=unitCost(u,k);
    if(S.money<c)return;
    var before=msMult(u.owned);
    S.money-=c;u.owned+=k;
    if(msMult(u.owned)>before){
      toast("⚡ "+u.name+" hit ×"+msMult(u.owned)+" milestone!");beep(880,.12,"sawtooth",.05);haptic('MEDIUM');
      var tube=document.getElementById('ms-'+u.id);
      if(tube){tube.classList.remove('flash-hit');void tube.offsetWidth;tube.classList.add('flash-hit');}
    }
    else beep(520,.05);
    render();
  }
  function hireMgr(u){
    if(u.mgr||u.owned===0||S.money<mgrCost(u))return;
    S.money-=mgrCost(u);u.mgr=true;
    toast("👔 "+MGRS[UNITS.indexOf(u)]+" hired! "+u.name+" ×2");
    beep(650,.12,"triangle",.06);render();
  }
  function buyUpgrade(g){
    var unlocked = !g.requires || UPGRADES.find(function(x){return x.id===g.requires}).done;
    if(!unlocked||g.done||S.money<g.cost)return;
    S.money-=g.cost;g.done=true; // effect is computed live by upgMult()
    if(g.mega){toast("⚛️ "+g.name+" online — ALL income ×"+g.mega+"!");beep(1100,.25,"sawtooth",.08);haptic('MEDIUM');}
    else{toast("🔧 "+g.name+" installed! +"+g.pct+"% income");beep(700,.1,"triangle",.06);}
    render();
  }

  var adCooldownUntil=0;
  function playAd(cb){
    var pRew=platformHook('showRewarded');
    if(pRew){
      pRew(cb, function(){ toast("📺 Ad not available right now — try again in a moment."); });
      return;
    }
    if(window.ChillAds && ChillAds.isNativeAdsAvailable()){
      ChillAds.showRewarded(cb, function(){ toast("📺 Ad not available right now — try again in a moment."); });
      return;
    }
    // Simulated ad — browser preview, or no AdMob plugin present.
    openModal(
      '<div class="modal-card__title">📺 Sponsor Break</div>'+
      '<div class="modal-card__desc">Enjoy this very real, definitely-not-simulated advertisement.</div>'+
      '<div class="modal-card__countdown" id="adcount">5</div>'
    );
    var n=5;
    var iv=setInterval(function(){
      n--;var el=document.getElementById('adcount');if(el)el.textContent=n;
      if(n<=0){clearInterval(iv);closeModal();cb();}
    },1000);
  }

  function doPrestige(){
    var g=prestGain();
    if(g<1){toast("❄️ Earn at least "+fmt(prestThreshold())+" this run to sell.");return;}
    openModal(
      '<img src="'+A.b3+'" alt="">'+
      '<div class="modal-card__title">Sell the Company?</div>'+
      '<div class="modal-card__desc">You\'ll reset cash, assets and upgrades — and receive '+
      '<b style="color:var(--c-premium)">'+g+' Frost Coins</b> (+'+(g*5)+'% income forever).</div>'+
      '<div class="modal-card__row">'+
        '<button class="bigbtn bigbtn--cy" id="mno">KEEP GRINDING</button>'+
        '<button class="bigbtn bigbtn--am" id="myes">SELL IT ❄️</button>'+
      '</div>'
    );
    document.getElementById('mno').onclick=closeModal;
    document.getElementById('myes').onclick=function(){
      S.frost+=g;S.prestiges++;S.money=0;S.runEarned=0;
      S.clickMult=1;S.globalMult=1;S.boostAd=0;S.boostHot=0;S.debuff=0;
      UNITS.forEach(function(u){u.owned=0;u.mult=1;u.mgr=false;});
      UPGRADES.forEach(function(x){x.done=false;});
      closeModal();
      toast("❄️ Company sold! +"+g+" Frost Coins. Back to the toolbox…");
      beep(200,.3,"sawtooth",.07);render();
      if(window.ChillAds) setTimeout(function(){ ChillAds.AdPolicy.maybeShowInterstitial(); },1200);
    };
  }

  // ---------- random events (verbatim logic) ----------
  function schedEvent(){setTimeout(fireEvent,45000+Math.random()*75000);}
  function fireEvent(){
    var roll=Math.random();
    if(roll<0.25){
      S.boostHot=Date.now()+30000;
      toast("🔥 HEATWAVE! Everyone needs AC — income ×3 for 30s!");beep(760,.2,"sawtooth",.06);
    }else if(roll<0.45){
      var tax=Math.floor(S.money*0.15);
      if(tax>10){
        openModal(
          '<div class="paper-ticket">'+
            '<div class="paper-ticket__dept">DEPT. OF REVENUE</div>'+
            '<div class="paper-ticket__title">NOTICE OF TAX AUDIT</div>'+
            '<div class="paper-ticket__lines"><i style="width:88%"></i><i style="width:70%"></i><i style="width:80%"></i></div>'+
            '<div class="paper-ticket__due">DUE: &minus;'+fmt(tax)+'</div>'+
            '<div class="paper-ticket__stamp">AUDIT</div>'+
          '</div>'+
          '<div class="modal-card__row" style="margin-top:16px">'+
            '<button class="bigbtn bigbtn--am" id="mpay">PAY NOW</button>'+
            '<button class="bigbtn bigbtn--cy" id="mad">📺 WRITE IT OFF</button>'+
          '</div>'
        );
        document.getElementById('mpay').onclick=function(){S.money-=tax;S.taxesPaid+=tax;closeModal();
          toast("🧾 Paid "+fmt(tax)+" in taxes. Ouch.");render();};
        document.getElementById('mad').onclick=function(){closeModal();playAd(function(){toast("🎉 Your accountant found a loophole. Tax waived!");});};
      }
    }else if(roll<0.62){
      var bonus=Math.max(100,totalIps()*90);
      earn(bonus);toast("💼 MEGA CONTRACT signed! Instant +"+fmt(bonus));beep(660,.15,"triangle",.06);
    }else if(roll<0.8){
      var fix=Math.floor(S.money*0.1);
      openModal(
        '<div class="breakdown-card">'+
          '<div class="breakdown-card__hazard"></div>'+
          '<div class="breakdown-card__glow"></div>'+
          '<div class="breakdown-card__body">'+
            '<div class="breakdown-card__img"><img src="'+A.u9+'" alt=""></div>'+
            '<div class="modal-card__title" style="margin-top:10px">COMPRESSOR DOWN</div>'+
            '<div class="modal-card__desc">Your main rig just died &mdash; income &minus;40% until repaired, or pay '+
            '<b style="color:var(--c-premium)">'+fmt(fix)+'</b> for an instant fix.</div>'+
          '</div>'+
        '</div>'+
        '<div class="modal-card__row" style="margin-top:16px">'+
          '<button class="bigbtn bigbtn--am" id="mfix">FIX NOW</button>'+
          '<button class="bigbtn bigbtn--cy" id="mfixad">📺 WATCH AD, FIX FREE</button>'+
          '<button class="bigbtn bigbtn--cy" id="mwait">LIMP ALONG</button>'+
        '</div>'
      );
      document.getElementById('mfix').onclick=function(){S.money-=fix;closeModal();toast("🔧 Fixed! Back to full power.");render();};
      document.getElementById('mfixad').onclick=function(){
        closeModal();
        playAd(function(){ toast("🔧 Fixed for free! Back to full power."); render(); });
      };
      document.getElementById('mwait').onclick=function(){S.debuff=Date.now()+25000;closeModal();toast("🐌 Income halved for 25s…");};
    }else{
      spawnGold();
    }
    schedEvent();
  }
  function spawnGold(){
    var g=document.getElementById('gold-snowflake');
    g.style.display="block";g.style.top=(15+Math.random()*45)+"%";
    g.style.animation="none";void g.offsetWidth;g.style.animation="";
    var off=setTimeout(function(){g.style.display="none";},9000);
    g.onclick=function(){
      clearTimeout(off);g.style.display="none";
      var bonus=Math.max(200,totalIps()*300);
      earn(bonus);beep(1000,.2,"triangle",.07);render();
      openModal(
        '<div class="modal-card__title">❄️✨ GOLDEN SNOWFLAKE!</div>'+
        '<div class="modal-card__desc">You collected <b style="color:var(--c-cash)">'+fmt(bonus)+'</b>.</div>'+
        '<div class="modal-card__row">'+
          '<button class="bigbtn bigbtn--cy" id="msnowclose">NICE</button>'+
          '<button class="bigbtn bigbtn--am" id="msnowdbl">📺 DOUBLE IT</button>'+
        '</div>'
      );
      document.getElementById('msnowclose').onclick=closeModal;
      document.getElementById('msnowdbl').onclick=function(){
        closeModal();
        playAd(function(){ earn(bonus); toast("❄️✨ Doubled! +"+fmt(bonus)); render(); });
      };
    };
  }

  // ---------- achievements ----------
  function checkAch(){
    ACH.forEach(function(a){
      if(!a.got&&a.c()){
        a.got=true;
        var el=document.getElementById('pin-'+a.id);
        if(el){el.classList.remove('locked');el.classList.add('just-unlocked');
          setTimeout(function(){el.classList.remove('just-unlocked');},600);}
        toast("🏅 Achievement: "+a.n+" (+2% income)");beep(920,.18,"sawtooth",.06);
      }
    });
    var gotCount=ACH.filter(function(a){return a.got}).length;
    // Achievement-count milestones pay gems (Phase 3.5 collections item) —
    // achGemTier persists so each tier grants exactly once, ever.
    while(S.achGemTier<ACH_GEM_TIERS.length && gotCount>=ACH_GEM_TIERS[S.achGemTier][0]){
      var gg=ACH_GEM_TIERS[S.achGemTier][1];
      S.achGemTier++; S.gems+=gg;
      toast("🏅 "+ACH_GEM_TIERS[S.achGemTier-1][0]+" achievements! 💎 +"+gg+" Gems!");
    }
    document.getElementById('ach-count').textContent=gotCount+"/"+ACH.length;
  }

  // ---------- missions ----------
  var MISSION_TICKETS = ["SERVICE CALL", "WORK ORDER", "JOB TICKET"];
  function renderMissions(){
    var el=document.getElementById('missions-row');
    var allClaimed=true;
    el.innerHTML = MISSIONS.map(function(m,i){
      var cur=Math.min(m.goal,Math.max(0,m.cur()));
      if(!m.claimed)allClaimed=false;
      if(cur>=m.goal)m.done=true;
      var ticket = MISSION_TICKETS[i] || "TICKET";
      var stampHtml = m.claimed ? '<div class="punch-card__stamp">CLAIMED</div>' : '';
      var rewardHtml = m.claimed ? '' :
        '<div class="punch-card__reward">'+
          '<span class="amt">'+(m.done?'TAP TO CLAIM':fmt(m.r()))+'</span>'+
          '<span class="progress">'+Math.floor(cur)+'/'+m.goal+'</span>'+
        '</div>';
      return (
        '<div class="punch-card'+(m.claimed?' punch-card--claimed':'')+'" data-mission="'+i+'" style="'+(m.done&&!m.claimed?'cursor:pointer':'')+'">' +
          '<div class="punch-card__holes"><i></i><i></i><i></i></div>' +
          '<div class="punch-card__perf"></div>' +
          '<div class="punch-card__title">'+ticket+'</div>' +
          '<div class="punch-card__desc">'+m.n+'</div>' +
          stampHtml +
          rewardHtml +
        '</div>'
      );
    }).join('');
    el.querySelectorAll('[data-mission]').forEach(function(card){
      var m = MISSIONS[+card.dataset.mission];
      if(m.done && !m.claimed){
        card.addEventListener('click', function(){
          var r=m.r();earn(r);m.claimed=true;
          beep(880,.15,"triangle",.07);render();
          openModal(
            '<div class="modal-card__title">🎁 Mission Complete!</div>'+
            '<div class="modal-card__desc">Reward collected: <b style="color:var(--c-cash)">'+fmt(r)+'</b></div>'+
            '<div class="modal-card__row">'+
              '<button class="bigbtn bigbtn--cy" id="mmsnclose">NICE</button>'+
              '<button class="bigbtn bigbtn--am" id="mmsndbl">📺 DOUBLE IT</button>'+
            '</div>'
          );
          document.getElementById('mmsnclose').onclick=closeModal;
          document.getElementById('mmsndbl').onclick=function(){
            closeModal();
            playAd(function(){ earn(r); toast("🎁 Doubled! +"+fmt(r)); render(); });
          };
        });
      }
    });
    if(allClaimed&&MISSIONS.length)rollMissions();
  }

  // ---------- rank ----------
  var rankIdx=-1;
  var rankCheckedOnce=false;
  function buildConfetti(){
    var el=document.getElementById('rankup-confetti');
    if(el.children.length) return;
    var html='';
    for(var i=0;i<14;i++){
      var left=(Math.random()*94+2).toFixed(1);
      var dur=(4.4+Math.random()*3).toFixed(2);
      var delay=(Math.random()*3).toFixed(2);
      html+='<i style="left:'+left+'%;animation-duration:'+dur+'s;animation-delay:'+delay+'s"></i>';
    }
    el.innerHTML=html;
  }
  function showRankUp(idx){
    buildConfetti();
    var prevName = idx>0 ? RANKS[idx-1][1] : RANKS[0][1];
    document.getElementById('rankup-badge').src=A[RANKS[idx][2]];
    document.getElementById('rankup-badge').style.filter=RANKS[idx][3]||"";
    document.getElementById('rankup-old').textContent=prevName;
    document.getElementById('rankup-new').innerHTML=RANKS[idx][1].split(' ').join('<br>');
    document.getElementById('rankup').classList.add('is-open');
    beep(840,.25,"sawtooth",.06);
  }
  function checkRank(){
    var i=0;RANKS.forEach(function(r,j){if(S.lifeEarned>=r[0])i=j;});
    if(i!==rankIdx){
      rankIdx=i;
      var hudImg=document.querySelector('#hud-rank img');
      hudImg.src=A[RANKS[i][2]];
      hudImg.style.filter=RANKS[i][3]||"";
      document.getElementById('hud-rank').title=RANKS[i][1];
      if(rankCheckedOnce && i>0){ showRankUp(i); }
    }
    rankCheckedOnce=true;
  }

  // ---------- save / load (format verbatim — same base64 JSON code) ----------
  var LOCAL_SAVE_KEY = "chillEmpireSave";

  function buildSaveData(){
    return {ts:Date.now(),S:Object.assign({},S),
      u:UNITS.map(function(u){return [u.owned,u.mult,u.mgr?1:0];}),
      g:UPGRADES.map(function(g){return g.done?1:0;}),
      l:LUX.map(function(l){return l.owned?1:0;}),
      a:ACH.map(function(a){return a.got?1:0;}),
      ms:{base:msBase,items:MISSIONS.map(function(m){return {goal:m.goal,done:m.done,claimed:m.claimed};})}};
  }
  function encodeSave(data){
    return btoa(unescape(encodeURIComponent(JSON.stringify(data))));
  }
  function decodeSave(code){
    return JSON.parse(decodeURIComponent(escape(atob(code))));
  }
  // applies a decoded save object to live state; returns offline-earnings seconds (or 0)
  function applySaveData(d){
    Object.assign(S,d.S);
    d.u.forEach(function(x,i){UNITS[i].owned=x[0];UNITS[i].mult=x[1];UNITS[i].mgr=!!x[2];});
    d.g.forEach(function(x,i){if(UPGRADES[i])UPGRADES[i].done=!!x;});
    // Migration for the 2026-08-28 upgrade rebalance: the old system BAKED
    // upgrade effects into clickMult/globalMult/unit.mult, so a pre-rebalance
    // save carries those giant multipliers forever. Upgrade effects are now
    // computed live from the done-flags (upgMult()), and nothing else ever
    // wrote these three, so hard-reset them on every load.
    S.clickMult=1;S.globalMult=1;
    UNITS.forEach(function(u){u.mult=1;});
    (d.l||[]).forEach(function(x,i){LUX[i].owned=!!x;});
    (d.a||[]).forEach(function(x,i){if(ACH[i])ACH[i].got=!!x;});
    restoreMissions(d.ms);
    return d.ts ? Math.min(offlineCapSec(),(Date.now()-d.ts)/1000) : 0;
  }
  function showWelcomeBack(away){
    var off=totalIps()*away*offlineRate();
    if(off>10){
      earn(off);render();
      openModal(
        '<img src="'+A.coin+'" style="width:80px;height:80px;border-radius:50%">'+
        '<div class="modal-card__title">Welcome back, boss!</div>'+
        '<div class="modal-card__desc">Your crews kept working while you were away<br>('+Math.floor(away/60)+' min offline, '+Math.round(offlineRate()*100)+'% rate):<br>'+
        '<b style="color:var(--c-cash);font-size:18px">+'+fmt(off)+'</b></div>'+
        '<div class="modal-card__row">'+
          '<button class="bigbtn bigbtn--cy" id="mok2" style="width:100%">COLLECT 💰</button>'+
        '</div>'+
        '<div class="modal-card__row" style="margin-top:8px">'+
          '<button class="bigbtn bigbtn--am" id="mok2dbl" style="width:100%">📺 DOUBLE IT</button>'+
        '</div>'
      );
      document.getElementById('mok2').onclick=function(){ closeModal(); afterWelcomeBack(); };
      document.getElementById('mok2dbl').onclick=function(){
        closeModal();
        playAd(function(){ earn(off); toast("💰 Doubled! +"+fmt(off)); render(); afterWelcomeBack(); });
      };
    }
  }
  // Natural break for an interstitial (Phase 3a): after the player has
  // dealt with the welcome-back reward, not stacked on top of it.
  function afterWelcomeBack(){
    if(window.ChillAds) setTimeout(function(){ ChillAds.AdPolicy.maybeShowInterstitial(); },800);
  }

  // Storage: native Capacitor Preferences when running in the shell (survives
  // app updates better than WebKit's localStorage), localStorage in a plain
  // browser. Same save format either way, so nothing else has to know which
  // backend is live — Capacitor auto-injects window.Capacitor.Plugins.* once
  // `npx cap sync` has copied the plugin native code in; no bundler/import
  // needed for the framework-free web core.
  function nativePlugin(name){
    return (window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform() && Capacitor.Plugins && Capacitor.Plugins[name]) || null;
  }
  // Optional platform adapter (Phase 5) — a build variant (e.g. YouTube
  // Playables) drops in a `window.ChillPlatform` script BEFORE game.js to
  // reroute storage/ads/audio. Absent (browser and the Capacitor apps),
  // every check below is false-y and behavior is byte-identical to before.
  function platformHook(name){
    return (window.ChillPlatform && window.ChillPlatform[name]) || null;
  }
  function storageSet(key,value){
    var ps=platformHook('storageSet');
    if(ps){ ps(key,value); return; }
    var prefs=nativePlugin('Preferences');
    if(prefs){ prefs.set({key:key,value:value}); }
    else{ try{ localStorage.setItem(key,value); }catch(e){} }
  }
  function storageGet(key,cb){
    var pg=platformHook('storageGet');
    if(pg){ pg(key,cb); return; }
    var prefs=nativePlugin('Preferences');
    if(prefs){ prefs.get({key:key}).then(function(r){ cb(r&&r.value?r.value:null); }).catch(function(){ cb(null); }); }
    else{ var v; try{ v=localStorage.getItem(key); }catch(e){ v=null; } cb(v); }
  }
  function storageRemove(key){
    var pr=platformHook('storageRemove');
    if(pr){ pr(key); return; }
    var prefs=nativePlugin('Preferences');
    if(prefs){ prefs.remove({key:key}); }
    else{ try{ localStorage.removeItem(key); }catch(e){} }
  }
  function haptic(style){
    try{ var h=nativePlugin('Haptics'); if(h) h.impact({style:style||'LIGHT'}); }catch(e){}
  }

  // Factory reset: wipe the save and reload. `resetting` gates autoSave —
  // without it the pagehide/interval autosave would write the live state
  // right back between the wipe and the reload (the exact trap that made
  // save-injection-by-localStorage impossible during testing).
  var resetting=false;
  function doFactoryReset(){
    openModal(
      '<div class="modal-card__title">⚠️ Factory Reset</div>'+
      '<div class="modal-card__desc">This erases EVERYTHING — cash, Frost Coins, gems, cities, skins, the lot. There is no undo.</div>'+
      '<div class="modal-card__row">'+
        '<button class="bigbtn bigbtn--cy" id="mrstno">KEEP MY EMPIRE</button>'+
        '<button class="bigbtn bigbtn--am" id="mrstyes">WIPE IT</button>'+
      '</div>'
    );
    document.getElementById('mrstno').onclick=closeModal;
    document.getElementById('mrstyes').onclick=function(){
      openModal(
        '<div class="modal-card__title">Last chance, boss.</div>'+
        '<div class="modal-card__desc">Really start over from one lone apprentice?</div>'+
        '<div class="modal-card__row">'+
          '<button class="bigbtn bigbtn--cy" id="mrstno2">CANCEL</button>'+
          '<button class="bigbtn bigbtn--am" id="mrstyes2">RESET FOREVER</button>'+
        '</div>'
      );
      document.getElementById('mrstno2').onclick=closeModal;
      document.getElementById('mrstyes2').onclick=function(){
        resetting=true;
        storageRemove(LOCAL_SAVE_KEY);
        setTimeout(function(){location.reload();},150); // give native Preferences.remove a beat
      };
    };
  }

  function autoSave(){
    if(resetting)return;
    storageSet(LOCAL_SAVE_KEY, encodeSave(buildSaveData()));
    var el=document.getElementById('save-meta');
    if(el) el.textContent = 'LAST WRITE · JUST NOW';
  }
  var hadSavedGame = false;
  function autoLoadOnBoot(cb){
    storageGet(LOCAL_SAVE_KEY, function(raw){
      if(raw){
        try{
          hadSavedGame = true;
          var away = applySaveData(decodeSave(raw));
          if(away>0) showWelcomeBack(away);
        }catch(e){}
      }
      cb();
    });
  }

  // Backgrounding: the app can be suspended (not killed) mid-session, so a
  // cold-boot-only offline-earnings check would miss that gap entirely.
  // Track the moment it went to the background and credit the elapsed time
  // when it comes back, on top of the boot-time check for a full process
  // restart. visibilitychange covers the browser preview too; the native
  // App plugin listeners (added in init(), once we know it's there) are the
  // more reliable native pause/resume signal.
  var lastPauseTs = null;
  function onBackground(){
    if(lastPauseTs===null) lastPauseTs = Date.now();
    autoSave();
  }
  function onForeground(){
    if(lastPauseTs===null) return;
    var away = Math.min(offlineCapSec(),(Date.now()-lastPauseTs)/1000);
    lastPauseTs = null;
    // A full-screen ad pauses/resumes the host app just like a real
    // backgrounding — don't mistake an ad closing for the player actually
    // returning (no welcome-back modal, no interstitial chaining).
    if(window.ChillAds && ChillAds.AdPolicy.adInProgress) return;
    if(away>5 && totalIps()*away*0.5>10){
      showWelcomeBack(away); // triggers the interstitial itself once its modal closes
    }else if(window.ChillAds){
      ChillAds.AdPolicy.maybeShowInterstitial();
    }
  }

  function doExport(){
    var code = encodeSave(buildSaveData());
    var copied = false;
    try{ if(navigator.clipboard){ navigator.clipboard.writeText(code); copied = true; } }catch(e){}
    document.getElementById('save-meta').textContent = 'LAST WRITE · JUST NOW';
    if(copied){
      toast("💾 Save code copied to clipboard!");
    }else{
      openModal(
        '<div class="modal-card__title">Save Code</div>'+
        '<div class="modal-card__desc">Copy this code somewhere safe:</div>'+
        '<textarea readonly style="width:100%;height:80px;background:#04090f;color:var(--c-active-2);border:1px solid rgba(234,246,255,.15);border-radius:8px;font-family:var(--font-mono);font-size:10px;padding:8px" onclick="this.select()">'+code+'</textarea>'+
        '<div class="modal-card__row" style="margin-top:12px"><button class="bigbtn bigbtn--cy" id="mok" style="width:100%">DONE</button></div>'
      );
      document.getElementById('mok').onclick=closeModal;
    }
  }
  function doImport(){
    openModal(
      '<div class="modal-card__title">Load Save Code</div>'+
      '<div class="modal-card__desc">Paste your punch-card save code below:</div>'+
      '<textarea id="importbox" placeholder="paste code here" style="width:100%;height:80px;background:#04090f;color:var(--c-active-2);border:1px solid rgba(234,246,255,.15);border-radius:8px;font-family:var(--font-mono);font-size:10px;padding:8px"></textarea>'+
      '<div class="modal-card__row" style="margin-top:12px">'+
        '<button class="bigbtn bigbtn--cy" id="mcancel">CANCEL</button>'+
        '<button class="bigbtn bigbtn--am" id="mimport">LOAD</button>'+
      '</div>'
    );
    document.getElementById('mcancel').onclick=closeModal;
    document.getElementById('mimport').onclick=function(){
      var raw = document.getElementById('importbox').value.trim();
      try{
        var away = applySaveData(decodeSave(raw));
        closeModal();render();autoSave();
        if(away>0) showWelcomeBack(away);
        else toast("📂 Save loaded. Welcome back, boss!");
      }catch(e){toast("❌ That code didn't work.");}
    };
  }

  // =====================================================================
  // RENDER
  // =====================================================================
  function renderTop(){
    document.getElementById('hud-funds').textContent=fmt(S.money);
    document.getElementById('hud-funds-2').textContent=fmt(S.money);
    document.getElementById('hud-ips').textContent="+"+fmt(totalIps())+"/s";
    document.getElementById('hud-tap-value').textContent="+"+fmt(clickValue())+"/TAP";
    document.getElementById('hud-coins').textContent=S.frost;
  }
  function renderBanners(){
    var b=document.getElementById('banners');var now=Date.now();var h="";
    if(weekendActive())h+='<div class="banner banner--wknd"><span>🎉 HEATWAVE WEEKEND ×2</span><span class="banner__t">SAT–SUN</span></div>';
    if(frenzyActive())h+='<div class="banner banner--ad"><span>❄️⚡ COLD SNAP — TAPS ×'+FRENZY.MULT+'</span><span class="banner__t">'+Math.ceil((frenzyUntil-now)/1000)+'s</span></div>';
    if(now<S.boostHot)h+='<div class="banner banner--hot"><span>🔥 HEATWAVE ×3</span><span class="banner__t">'+Math.ceil((S.boostHot-now)/1000)+'s</span></div>';
    if(now<S.boostAd)h+='<div class="banner banner--ad"><span>📺 AD BOOST ×2</span><span class="banner__t">'+Math.ceil((S.boostAd-now)/1000)+'s</span></div>';
    if(now<S.debuff)h+='<div class="banner banner--brk"><span>⚠️ BREAKDOWN ×0.5</span><span class="banner__t">'+Math.ceil((S.debuff-now)/1000)+'s</span></div>';
    b.innerHTML=h;
  }
  function render(){
    renderTop();
    UNITS.forEach(function(u,i){
      var el=document.getElementById('unit-'+u.id);
      var prev=i===0?null:UNITS[i-1];
      var vis=i===0||(prev&&prev.owned>0)||S.runEarned>=u.cost*0.4;
      el.style.display = vis ? '' : 'none';
      if(!vis)return;
      document.getElementById('inc-'+u.id).textContent="×"+String(u.owned).padStart(2,'0')+" · "+(u.owned>0
        ?"+"+fmt(unitIncome(u))+"/S"
        :"+"+fmt(u.inc*u.mult*S.globalMult*upgMult()*frostMult()*cityMult())+"/S EA");
      var nm=nextMs(u.owned);
      var tube=document.getElementById('ms-'+u.id);
      var countEl=document.getElementById('own-'+u.id);
      if(nm){var lo=MS[MS.indexOf(nm)-1]||0;
        tube.style.width=(100*(u.owned-lo)/(nm-lo))+"%";
        tube.classList.remove('milestone');
        countEl.textContent=u.owned+"/"+nm;
      }else{tube.style.width="100%";tube.classList.add('milestone');countEl.textContent=u.owned+" MAX";}
      var k=S.buyAmount==="MAX"?Math.max(1,maxBuy(u)):S.buyAmount;
      var c=unitCost(u,k);
      var b=document.getElementById('buy-'+u.id);
      var kLabel = S.buyAmount==="MAX" ? k : S.buyAmount;
      b.innerHTML='BUY'+(kLabel>1?' ×'+kLabel:'')+'<br>'+fmt(c);
      b.classList.toggle('keycap--disabled', S.money<c);
      var mb=document.getElementById('mgr-'+u.id);
      if(u.mgr){
        mb.className='plaque';
        mb.textContent="👔 "+MGRS[i].split(" ")[0]+" ✓";
        mb.disabled=true;
      }else{
        mb.className='plaque plaque--empty';
        mb.textContent="HIRE MANAGER · "+fmt(mgrCost(u));
        mb.disabled=u.owned===0||S.money<mgrCost(u);
        mb.style.opacity = mb.disabled ? '.45' : '1';
      }
    });

    LUX.forEach(function(l){
      var el=document.getElementById('lux-'+l.id);
      var priceEl=document.getElementById('price-'+l.id);
      el.classList.toggle('is-owned', l.owned);
      var existingSold = el.querySelector('.lux-item__sold');
      if(l.owned){
        priceEl.textContent = fmt(l.cost);
        priceEl.className = 'lux-item__price lux-item__price--locked';
        if(!existingSold){
          var s=document.createElement('div');s.className='lux-item__sold';s.textContent='SOLD';el.appendChild(s);
        }
      }else{
        priceEl.textContent = fmt(l.cost);
        priceEl.title = "+"+l.b+"% income";
        priceEl.className = 'lux-item__price ' + (S.money>=l.cost ? 'lux-item__price--afford' : 'lux-item__price--locked');
        if(existingSold) existingSold.remove();
      }
    });
    document.getElementById('hud-networth').textContent=fmt(netWorth());
    var luxOwnedCount=LUX.filter(function(l){return l.owned}).length;
    var collEl=document.getElementById('showroom-collection');
    var setsDone=LUX_SETS.filter(setDone).length;
    collEl.textContent = luxOwnedCount>=LUX.length
      ? "★ FULL COLLECTION — +10% INCOME ★"
      : luxOwnedCount+"/"+LUX.length+" COLLECTED · SETS "+setsDone+"/"+LUX_SETS.length+" (+5% EACH) · ALL 12 = +10%";
    collEl.classList.toggle('is-complete', luxOwnedCount>=LUX.length);

    checkAch();
    renderMissions();
    renderDaily();
    renderCity();
    renderVault();
    renderPiggy();
    renderQuest();

    // Cold Snap gauge: decays between render ticks, drains as the burst runs out
    if(!frenzyActive()) frenzyCharge=Math.max(0,frenzyCharge-FRENZY.DECAY_PER_TICK);
    var ff=document.getElementById('frenzy-fill');
    if(ff){
      var pct=frenzyActive() ? 100*(frenzyUntil-Date.now())/FRENZY.DURATION_MS : 100*frenzyCharge/FRENZY.CHARGE_MAX;
      ff.style.width=Math.max(0,Math.min(100,pct))+"%";
      ff.classList.toggle('is-hot',frenzyActive());
    }
    var therm=document.querySelector('.thermostat');
    if(therm)therm.classList.toggle('is-frenzy',frenzyActive());

    var ml=document.getElementById('missions-label');
    if(ml)ml.textContent=(S.city>0?CITIES[S.city].flag+" "+CITIES[S.city].n+" · ":"")+"DAILY MISSIONS";

    UPGRADES.forEach(function(g){
      var el=document.getElementById('upg-'+g.id);
      var tag=document.getElementById('tag-'+g.id);
      var btn=document.getElementById('btn-'+g.id);
      var unlocked = !g.requires || UPGRADES.find(function(x){return x.id===g.requires}).done;
      var visible = unlocked && (g.done || S.lifeEarned>=g.cost*0.3);
      el.style.display = visible ? '' : 'none';
      if(!visible)return;
      if(g.done){
        tag.textContent='OWNED';tag.className='part-card__tag part-card__tag--owned';
        btn.textContent='INSTALLED';btn.className='part-card__btn part-card__btn--installed';
      }else{
        tag.textContent=fmt(g.cost);tag.className='part-card__tag part-card__tag--price';
        var afford = S.money>=g.cost;
        btn.textContent='INSTALL';
        btn.className='part-card__btn '+(afford?'part-card__btn--buy':'part-card__btn--disabled');
      }
    });

    var pg=prestGain();
    document.getElementById('hud-frostcoins').textContent = pg>0
      ? "+"+pg+" FROST COINS"
      : "REACH "+fmt(prestThreshold())+" THIS RUN TO SELL";
    document.getElementById('btn-prestige').disabled = pg<1;
    document.getElementById('btn-prestige').style.opacity = pg<1 ? '.5' : '1';

    document.getElementById('stat-total-earned').textContent=fmt(S.lifeEarned);
    document.getElementById('stat-run').textContent=fmt(S.runEarned);
    document.getElementById('stat-taps').textContent=S.clicks.toLocaleString("en-US");
    document.getElementById('stat-prestiges').textContent=S.prestiges;
    document.getElementById('stat-tax').textContent=fmt(S.taxesPaid);
    document.getElementById('stat-time').textContent=Math.floor((Date.now()-S.started)/60000)+"m";

    var adBtn = document.getElementById('ad-status');
    if(Date.now() < S.boostAd){
      adBtn.textContent = "ACTIVE — " + Math.ceil((S.boostAd-Date.now())/1000) + "s LEFT";
    }else if(Date.now() < adCooldownUntil){
      adBtn.textContent = "RECHARGING — " + Math.ceil((adCooldownUntil-Date.now())/1000) + "s";
    }else{
      adBtn.textContent = "2× INCOME · 2 MIN";
    }

    document.getElementById('stat-gems').textContent = "💎 " + S.gems.toLocaleString("en-US");
    var iapBtn = document.getElementById('btn-remove-ads');
    var iapLabel = document.getElementById('btn-remove-ads-label');
    var iapStatus = document.getElementById('iap-status');
    if(S.removeAds){
      iapLabel.textContent = "OWNED";
      iapBtn.disabled = true; iapBtn.style.opacity = '.6';
      iapStatus.textContent = "✅ ADS REMOVED";
    }else if(window.ChillIAP && ChillIAP.isAvailable()){
      var price = ChillIAP.priceString();
      iapLabel.textContent = price || "BUY";
      iapBtn.disabled = false; iapBtn.style.opacity = '1';
      iapStatus.textContent = "💎 +"+ChillIAP.GEM_GRANT+" GEMS INCLUDED";
    }else{
      iapLabel.textContent = "N/A";
      iapBtn.disabled = true; iapBtn.style.opacity = '.5';
      iapStatus.textContent = "Not available in this preview";
    }

    checkRank();
    renderBanners();
  }

  // =====================================================================
  // WIRE UP STATIC CONTROLS
  // =====================================================================
  function init(){
    autoLoadOnBoot(initAfterLoad);
  }
  function initAfterLoad(){
    if(window.ChillAds){
      ChillAds.init();
      ChillAds.AdPolicy.isNewPlayerSession = !hadSavedGame;
    }
    if(window.ChillIAP){
      ChillIAP.setOnChange(function(owned){
        var justPurchased = owned && !S.removeAds; // persisted flag — see iap.js for why this can't live there
        S.removeAds=owned;
        if(justPurchased){ S.gems+=ChillIAP.GEM_GRANT; toast("💎 +"+ChillIAP.GEM_GRANT+" Frost Gems!"); autoSave(); }
        render();
      });
      ChillIAP.init();
    }
    renderTabBars();
    buildUnits();
    buildUpgrades();
    buildShowroom();
    buildPins();
    buildDailyDays();
    buildVault();
    applyCityLook();
    if(!MISSIONS.length) rollMissions(); // no save loaded (or it had no missions) — roll fresh ones
    else if(!S.msDate) S.msDate=todayStr(); // pre-daily-missions save — keep its progress, start dating from today
    else if(S.msDate!==todayStr()) rollMissions(); // new calendar day — 3 fresh daily missions

    document.getElementById('btn-daily-claim').addEventListener('click', claimDaily);
    document.getElementById('hq-order').addEventListener('click', claimQuest);
    updateTicker();
    setInterval(updateTicker, 25000);
    document.getElementById('btn-relocate').addEventListener('click', doRelocate);
    document.getElementById('btn-free-warp').addEventListener('click', doFreeWarp);
    document.getElementById('btn-piggy-gems').addEventListener('click', function(){
      if(S.piggy<1)return;
      if(S.gems<PIGGY_GEM_COST){toast("💎 Need "+PIGGY_GEM_COST+" gems to crack it — or watch the ads instead!");return;}
      S.gems-=PIGGY_GEM_COST;crackPiggy();
    });
    document.getElementById('btn-piggy-ads').addEventListener('click', function(){
      if(S.piggy<1)return;
      playAd(function(){
        piggyAdsLeft--;
        if(piggyAdsLeft<=0){crackPiggy();}
        else{toast("🐷 Crack! "+piggyAdsLeft+" more "+(piggyAdsLeft===1?"ad":"ads")+" to open it…");beep(520,.08);render();}
      });
    });

    document.getElementById('btn-mute').addEventListener('click', function(){
      S.muted=!S.muted;
      document.getElementById('btn-mute').innerHTML = S.muted ? '&#128263;' : '&#128266;';
    });

    var dial=document.getElementById('btn-tap');
    dial.addEventListener('pointerdown', function(ev){
      frenzyTap();
      var v=clickValue();earn(v);S.clicks++;
      beep(300+Math.random()*80,.04,"square",.03);
      haptic('LIGHT');
      if(window.ChillAds) ChillAds.AdPolicy.markTapped();
      var f=document.createElement('div');
      f.className='tap-float';f.textContent="+"+fmt(v);
      f.style.cssText='position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font:800 16px var(--font-mono);color:var(--c-cash);pointer-events:none;text-shadow:0 0 8px rgba(90,222,138,.9);z-index:6;animation:tapRise 1s ease-out forwards';
      dial.parentElement.appendChild(f);
      setTimeout(function(){f.remove();},1000);
      renderTop();
    });

    document.getElementById('btn-buymode').addEventListener('click', function(){
      S.buyAmount = S.buyAmount===1?10:S.buyAmount===10?25:S.buyAmount===25?"MAX":1;
      document.getElementById('btn-buymode').textContent="BUY ×"+S.buyAmount;
      render();
    });

    document.getElementById('btn-prestige').addEventListener('click', doPrestige);

    document.getElementById('btn-ad').addEventListener('click', function(){
      if(Date.now()<adCooldownUntil){toast("⏳ Booster recharging…");return;}
      playAd(function(){
        S.boostAd=Date.now()+120000;adCooldownUntil=Date.now()+300000;
        toast("📺 2× income for 2 minutes!");beep(900,.15,"sawtooth",.06);
        render();
      });
    });

    document.getElementById('btn-remove-ads').addEventListener('click', function(){
      if(S.removeAds) return;
      if(!(window.ChillIAP && ChillIAP.isAvailable())){ toast("🛒 Not available in this preview."); return; }
      ChillIAP.buy(function(reason){
        if(reason==="cancelled") return;
        toast("🛒 Purchase didn't go through — try again in a moment.");
      });
    });
    document.getElementById('btn-restore').addEventListener('click', function(){
      if(!(window.ChillIAP && ChillIAP.isAvailable())){ toast("🛒 Not available in this preview."); return; }
      toast("🔄 Restoring purchases…");
      ChillIAP.restore(function(owned){
        toast(owned ? "✅ Purchases restored!" : "No previous purchases found.");
      }, function(){ toast("🛒 Restore failed — try again in a moment."); });
    });

    document.getElementById('btn-save').addEventListener('click', doExport);
    document.getElementById('btn-load').addEventListener('click', doImport);
    document.getElementById('btn-reset').addEventListener('click', doFactoryReset);

    document.getElementById('rankup-claim').addEventListener('click', function(){
      document.getElementById('rankup').classList.remove('is-open');
      beep(440,.03);
      if(window.ChillAds) setTimeout(function(){ ChillAds.AdPolicy.maybeShowInterstitial(); },1000);
    });

    document.getElementById('modal').addEventListener('click', function(ev){
      if(ev.target.id === 'modal') closeModal();
    });

    render();
    setInterval(render, 300);

    var last = performance.now();
    function loop(t){
      var dt = Math.min((t-last)/1000, 1); last = t;
      var g = totalIps()*dt;
      if(g>0) earn(g);
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
    schedEvent();
    if(!hadSavedGame){
      setTimeout(function(){ toast("🌡️ Welcome, boss! Tap the thermostat to run your first service call."); }, 600);
    }

    // auto-save: every 10s, and whenever the app is backgrounded/closed
    setInterval(autoSave, 10000);
    document.addEventListener('visibilitychange', function(){
      if(document.visibilityState==='hidden') onBackground(); else onForeground();
    });
    window.addEventListener('pagehide', autoSave);
    var appPlugin=nativePlugin('App');
    if(appPlugin){
      appPlugin.addListener('pause', onBackground);
      appPlugin.addListener('resume', onForeground);
    }
    // Platform adapter: the game is now interactive (Playables' gameReady
    // gate); hand it the hooks it may need for its own lifecycle events.
    var pReady=platformHook('ready');
    if(pReady) pReady({save:autoSave, onPause:onBackground, onResume:onForeground});
  }

  // extra keyframe for the tap float number (not in the original stylesheet)
  var style = document.createElement('style');
  style.textContent = '@keyframes tapRise{0%{opacity:1;transform:translate(-50%,-50%) scale(1)}100%{opacity:0;transform:translate(-50%,-140%) scale(1.15)}}';
  document.head.appendChild(style);

  document.addEventListener('DOMContentLoaded', init);
})();
