/* Neoncyberpunk — mint UI: 24h free whitelist, then on-chain priced mint */
(function () {
  const C = window.CONFIG;
  const ABI = [
    "function totalSupply() view returns (uint256)",
    "function wlEnd() view returns (uint256)",
    "function wlOpen() view returns (bool)",
    "function publicOpen() view returns (bool)",
    "function freeQuota(address) view returns (uint256)",
    "function balanceOf(address) view returns (uint256)",
    "function PUBLIC_PRICE() view returns (uint256)",
    "function freeMint(uint256 count)",
    "function publicMint(uint256 count) payable",
  ];

  let provider, signer, account;
  const $ = (id) => document.getElementById(id);
  const short = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
  const fmt = (wei, d = 6) => Number(ethers.formatEther(wei)).toFixed(d).replace(/0+$/, "").replace(/\.$/, "");

  function setStatus(msg, kind) {
    const el = $("status");
    if (!el) return;
    el.textContent = msg || "";
    el.dataset.kind = kind || "";
  }

  async function ensureChain() {
    const hex = "0x" + C.CHAIN_ID.toString(16);
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    } catch (e) {
      if (e.code === 4902 || /Unrecognized chain/i.test(e.message || "")) {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [{
            chainId: hex,
            chainName: C.CHAIN_NAME,
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
            rpcUrls: [C.RPC],
            blockExplorerUrls: [C.EXPLORER],
          }],
        });
      } else throw e;
    }
  }

  async function connect() {
    if (!window.ethereum) { setStatus("No wallet found. Open this page in a wallet browser.", "err"); return; }
    try {
      await ensureChain();
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      account = accounts[0];
      provider = new ethers.BrowserProvider(window.ethereum, "any");
      signer = await provider.getSigner();
      window.ethereum.on?.("accountsChanged", () => location.reload());
      window.ethereum.on?.("chainChanged", () => location.reload());
      if ($("connect")) $("connect").textContent = short(account);
      setStatus("Connected on " + C.CHAIN_NAME, "ok");
      await refresh();
    } catch (e) {
      setStatus(e.shortMessage || e.message || "Connection rejected", "err");
    }
  }

  function readOnly() {
    provider = provider || new ethers.JsonRpcProvider(C.RPC, C.CHAIN_ID, { staticNetwork: true });
    return new ethers.Contract(C.CONTRACT, ABI, signer || provider);
  }

  function phaseLabel(state) {
    if (state.soldOut) return "SOLD OUT";
    if (state.wlOpen) return "WHITELIST · FREE";
    if (state.publicOpen) return "PUBLIC · " + C.FEE + " ETH FEE";
    return "NOT STARTED";
  }

  async function refresh() {
    const supplyEl = $("supply");
    const phaseEl = $("phase");
    const timerEl = $("timer");
    if (!C.CONTRACT) {
      if (supplyEl) supplyEl.textContent = "not deployed";
      if (phaseEl) phaseEl.textContent = "—";
      updateQuote();
      return;
    }
    try {
      const c = readOnly();
      const [supply, wlEnd, wlOpen, publicOpen, price] = await Promise.all([
        c.totalSupply(), c.wlEnd(), c.wlOpen(), c.publicOpen(), c.PUBLIC_PRICE(),
      ]);
      const n = Number(supply);
      if (supplyEl) supplyEl.textContent = n.toLocaleString() + " / " + C.MAX_SUPPLY.toLocaleString();
      const state = { wlOpen, publicOpen, soldOut: n >= C.MAX_SUPPLY };
      wlOpenNow = !!wlOpen;
      if (phaseEl) phaseEl.textContent = phaseLabel(state);

      const left = Number(wlEnd) * 1000 - Date.now();
      if (timerEl) {
        if (state.wlOpen && left > 0) {
          const h = Math.floor(left / 3.6e6);
          const m = Math.floor((left % 3.6e6) / 6e4);
          const s = Math.floor((left % 6e4) / 1000);
          timerEl.textContent = "whitelist ends in " + h + "h " + m + "m " + s + "s";
        } else {
          timerEl.textContent = state.publicOpen ? "public mint open" : "mint closed";
        }
      }
      const feeEl = $("fee");
      if (feeEl) feeEl.textContent = fmt(price) + " ETH";

      if (account) {
        const [bal, q] = await Promise.all([c.balanceOf(account), c.freeQuota(account)]);
        if ($("mine")) $("mine").textContent = Number(bal).toLocaleString();
        if ($("quota")) $("quota").textContent = Number(q).toLocaleString();
      }
      updateQuote(state);
    } catch (e) {
      if (supplyEl) supplyEl.textContent = "read error";
    }
  }

  let wlOpenNow = false;
  const WL_LIMIT = 5;

  function count() {
    const el = $("count");
    const cap = wlOpenNow ? WL_LIMIT : C.MAX_PER_TX;
    const n = Math.max(1, Math.min(cap, parseInt(el?.value || "1", 10) || 1));
    if (el) el.value = n;
    return n;
  }

  function updateQuote(state) {
    const q = $("quote");
    if (!q) return;
    const n = count();
    const total = (parseFloat(C.FEE) * n).toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
    q.textContent = state && state.wlOpen
      ? n + " free during whitelist"
      : total + " ETH for " + n;
  }

  async function mint() {
    if (!C.CONTRACT) { setStatus("Contract is not deployed yet.", "err"); return; }
    if (!signer) { await connect(); if (!signer) return; }
    const n = count();
    const btn = $("mintBtn");
    try {
      btn.disabled = true; btn.textContent = "Confirm in wallet…";
      const c = new ethers.Contract(C.CONTRACT, ABI, signer);
      const [wlOpen, price] = await Promise.all([c.wlOpen(), c.PUBLIC_PRICE()]);
      const tx = wlOpen ? await c.freeMint(n) : await c.publicMint(n, { value: price * BigInt(n) });
      setStatus("Sent " + short(tx.hash), "ok");
      btn.textContent = "Mining…";
      await tx.wait();
      setStatus("Minted " + n + " Neoncyberpunk. " + short(tx.hash), "ok");
      await refresh();
    } catch (e) {
      setStatus(e.shortMessage || e.reason || e.message || "Mint failed", "err");
    } finally {
      btn.disabled = false; btn.textContent = "MINT";
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("connect")?.addEventListener("click", connect);
    $("mintBtn")?.addEventListener("click", mint);
    $("count")?.addEventListener("input", () => updateQuote());
    $("plus")?.addEventListener("click", () => { $("count").value = Math.min(wlOpenNow ? WL_LIMIT : C.MAX_PER_TX, count() + 1); updateQuote(); });
    $("minus")?.addEventListener("click", () => { $("count").value = Math.max(1, count() - 1); updateQuote(); });
    document.querySelectorAll("[data-max]").forEach((b) => b.addEventListener("click", () => { $("count").value = wlOpenNow ? WL_LIMIT : C.MAX_PER_TX; updateQuote(); }));
    refresh();
    setInterval(refresh, 15000);
  });
})();
