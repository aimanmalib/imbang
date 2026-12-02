"use strict";
var ImbangQorex = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // web/src/qorex.ts
  var qorex_exports = {};
  __export(qorex_exports, {
    connect: () => connect,
    ready: () => ready,
    sign: () => sign
  });

  // node_modules/.pnpm/@qorechain+qorex-types@0.1.0/node_modules/@qorechain/qorex-types/dist/index.js
  var QORECHAIN_TESTNET_CHAIN_ID = "qorechain-diana";
  var QOREX_DOWNLOAD_URLS = {
    /** Chrome Web Store (Chrome, Brave, Edge and other Chromium browsers). */
    chrome: "https://chromewebstore.google.com/detail/qorex/cflpnggbnnifibblifgbeobogdpfjpcg",
    /** Firefox Add-ons. */
    firefox: "https://addons.mozilla.org/firefox/addon/qorex/",
    /** Mac App Store: the app that carries the Safari extension. */
    safari: "https://apps.apple.com/us/app/qorex-wallet/id6794132220",
    /** App Store (iPhone). */
    ios: "https://apps.apple.com/us/app/qorex/id6791256626",
    /** Google Play. */
    android: "https://play.google.com/store/apps/details?id=network.qore.qorex",
    /** Product site. */
    website: "https://www.qorechain.io"
  };
  function hasWindow() {
    return typeof window !== "undefined" && typeof window.addEventListener === "function";
  }
  function injected() {
    if (!hasWindow()) return void 0;
    const q = window.qorex;
    return q && typeof q === "object" ? q : void 0;
  }
  function getQorexNative() {
    const native = injected()?.native;
    if (!native || typeof native.getKey !== "function" || typeof native.signDirect !== "function") return void 0;
    return native;
  }
  function isQorexInstalled() {
    const q = injected();
    if (!q) return false;
    return getQorexNative() !== void 0 || typeof q.evm?.request === "function";
  }
  function hasCapability(native, capability) {
    const caps = native?.capabilities;
    return Array.isArray(caps) && caps.includes(capability);
  }

  // web/src/qorex.ts
  function ready() {
    const native = getQorexNative();
    if (!isQorexInstalled() || !native) return { ok: false, reason: "not-installed", install: QOREX_DOWNLOAD_URLS.chrome };
    if (!hasCapability(native, "signArbitrary")) return { ok: false, reason: "no-sign-arbitrary", install: QOREX_DOWNLOAD_URLS.chrome };
    return { ok: true, chainId: QORECHAIN_TESTNET_CHAIN_ID };
  }
  async function connect() {
    const native = getQorexNative();
    await native.enable(QORECHAIN_TESTNET_CHAIN_ID);
    const key = await native.getKey(QORECHAIN_TESTNET_CHAIN_ID);
    return key.bech32Address;
  }
  async function sign(signer, text) {
    const native = getQorexNative();
    return native.signArbitrary(QORECHAIN_TESTNET_CHAIN_ID, signer, text);
  }
  return __toCommonJS(qorex_exports);
})();
