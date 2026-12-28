const MODEL = "gemini-3.5-flash-lite";
const KM_TARIEF = 0.10;

const btnAnalyze = document.getElementById("btnAnalyze");
const btnKey = document.getElementById("btnKey");
const goalInput = document.getElementById("goalInput");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");

let lastResult = null;

function floorTo5(v) {
  return Math.max(0, Math.floor(v / 5) * 5);
}

async function getApiKey(force = false) {
  const { geminiApiKey = "" } = await chrome.storage.local.get("geminiApiKey");
  if (!geminiApiKey || force) {
    const entered = prompt("Voer je Gemini API-key in:", geminiApiKey);
    if (!entered || !entered.trim()) return "";
    const clean = entered.trim();
    await chrome.storage.local.set({ geminiApiKey: clean });
    return clean;
  }
  return geminiApiKey;
}

function buildPrompt(title, url, text, hasImage) {
  return `Je bent een nuchtere taxateur voor tweedehands autovelgen en banden in België en Nederland (2dehands.be / Marktplaats).
Bepaal eerst ONAFHANKELIJK de marktwaarde voor doorverkoop (snelle tot normale verkoopprijs, geen dealerprijs).
Negeer de vraagprijs VOLLEDIG bij verkoop_laag, verkoop_hoog en realistische_verkoopwaarde; vergelijk die pas in "reasoning".

Als waarden zoals ET, gatcirkel, diameter of OEM-status niet letterlijk in de tekst staan:
- Leid ze alleen af als dat logisch volgt uit merk/model/styling${hasImage ? " of de screenshot" : ""}.
- Zet bij "specs_zekerheid" op "zeker" (letterlijk vermeld), "geschat" (afgeleid uit model/foto) of "onbekend" (niet te bepalen).
- Gebruik bij geschatte waarden een "~" ervoor (bijv. "~45", "~5x112").

Weeg expliciet mee:
1. OEM vs. replica (originele fabrieksvelgen behouden waarde; replica's/onbekend zakken).
2. Staat en zichtbaarheid (stoeprandschade, lak, krom/gelast, onvolledige foto's).
3. Banden (merk, seizoen, profiel, DOT, TPMS).
4. Courantheid (16–19 inch, gangbare steek).
5. Locatie & enkele rijafstand in km vanaf Leopoldsburg (0 indien onbekend).

Titel: ${title}
URL: ${url}
Tekst: ${text.slice(0, 5000)}

Geef ALLEEN geldige JSON:
{
  "vraagprijs": 0,
  "locatie": "onbekend",
  "afstand_enkel_km": 0,
  "diameter": "onbekend",
  "gatcirkel": "onbekend",
  "et": "?",
  "bandenmaat": "onbekend",
  "oem_status": "OEM | replica | onbekend",
  "specs_zekerheid": "zeker | geschat | onbekend",
  "verkoop_laag": 0,
  "verkoop_hoog": 0,
  "realistische_verkoopwaarde": 0,
  "reasoning": "max 2 zinnen; vermeld expliciet wat geschat of onbekend is"
}`;
}

async function readActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:\/\//i.test(tab.url || "")) {
    throw new Error("Geen gewone webpagina actief.");
  }
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => ({
      title: document.title || "",
      url: location.href,
      text: (document.body?.innerText || "").replace(/\s+/g, " ").trim()
    })
  });

  let screenshotBase64 = "";
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 65 });
    screenshotBase64 = dataUrl.split(",")[1] || "";
  } catch (_) {
    screenshotBase64 = "";
  }

  return { ...(injection?.result || {}), screenshotBase64 };
}

function renderResult(r) {
  const inkoop = parseFloat(r.vraagprijs) || 0;
  const laag = parseFloat(r.verkoop_laag) || 0;
  const hoog = parseFloat(r.verkoop_hoog) || 0;
  const verkoop = parseFloat(r.realistische_verkoopwaarde) || (laag && hoog ? (laag + hoog) / 2 : (hoog || laag || 0));
  const kmEnkel = parseFloat(r.afstand_enkel_km) || 0;
  const kmTotaal = kmEnkel * 2;
  const reis = kmTotaal * KM_TARIEF;
  const totaleKosten = inkoop + reis;
  const winst = verkoop - totaleKosten;
  const roi = totaleKosten > 0 ? winst / totaleKosten : 0;
  const doelwinst = Math.max(0, parseFloat(goalInput.value) || 0);

  const isNear = kmEnkel <= 30;
  const minWinst = isNear ? 50 : 100;
  const minRoi = isNear ? 0.30 : 0.50;

  const maxBod = floorTo5(verkoop - reis - doelwinst);
  const startBod = floorTo5(maxBod * 0.9);

  document.getElementById("meta").innerHTML =
    `<strong>€${inkoop}</strong> | ${r.diameter}" | ${r.gatcirkel} | ET${r.et} | ${r.oem_status || "onbekend"} (${r.specs_zekerheid || "onbekend"})<br>` +
    `${r.locatie} (~${kmEnkel} km enkel, ${kmTotaal} km h&t)`;

  document.getElementById("inkoop").textContent = `€${inkoop.toFixed(2)}`;
  document.getElementById("reis").textContent = `€${reis.toFixed(2)}`;
  document.getElementById("totaleKosten").textContent = `€${totaleKosten.toFixed(2)}`;
  document.getElementById("verkoop").textContent = `€${verkoop.toFixed(2)}`;
  document.getElementById("verkoopRange").textContent = (laag || hoog) ? `€${laag.toFixed(0)} – €${hoog.toFixed(0)}` : "onbekend";

  const wEl = document.getElementById("winst");
  wEl.textContent = `€${winst.toFixed(2)}`;
  wEl.className = winst >= 0 ? "pos" : "neg";
  document.getElementById("roi").textContent = `${(roi * 100).toFixed(1)}%`;

  document.getElementById("bidBox").innerHTML =
    `Startbod: <strong>€${startBod}</strong> | Max. bod (voor €${doelwinst}): <strong>€${maxBod}</strong>`;

  const v = document.getElementById("verdict");
  if (winst >= minWinst || roi >= minRoi) {
    v.textContent = "AANTREKKELIJK";
    v.className = "verdict ok";
  } else if (winst >= minWinst * 0.5 || roi >= minRoi * 0.5) {
    v.textContent = "KRAP";
    v.className = "verdict mid";
  } else {
    v.textContent = "TE DUUR";
    v.className = "verdict bad";
  }

  document.getElementById("reason").textContent = r.reasoning || "";
  resultEl.style.display = "block";
}

async function analyze() {
  try {
    const apiKey = await getApiKey(false);
    if (!apiKey) {
      statusEl.textContent = "Geen API-key ingesteld.";
      return;
    }
    statusEl.textContent = "Actieve tab en beeld uitlezen...";
    const page = await readActiveTab();
    if (!page?.text || page.text.length < 30) {
      throw new Error("Te weinig tekst op de pagina.");
    }

    const parts = [{ text: buildPrompt(page.title, page.url, page.text, Boolean(page.screenshotBase64)) }];
    if (page.screenshotBase64) {
      parts.push({ inline_data: { mime_type: "image/jpeg", data: page.screenshotBase64 } });
    }

    statusEl.textContent = "Analyseren met Gemini...";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json" }
      })
    });
    if (!res.ok) throw new Error(`API-fout ${res.status}`);

    const data = await res.json();
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    lastResult = parsed;
    renderResult(parsed);
    statusEl.textContent = page.screenshotBase64 ? "Klaar (met screenshot)." : "Klaar (alleen tekst).";
  } catch (err) {
    statusEl.textContent = "Fout: " + err.message;
  }
}

btnKey.onclick = async () => {
  await getApiKey(true);
  statusEl.textContent = "API-key opgeslagen.";
};

goalInput.onchange = async () => {
  await chrome.storage.local.set({ doelwinst: goalInput.value });
  if (lastResult) renderResult(lastResult);
};

chrome.storage.local.get("doelwinst", ({ doelwinst }) => {
  if (doelwinst !== undefined) goalInput.value = doelwinst;
});

btnAnalyze.onclick = analyze;