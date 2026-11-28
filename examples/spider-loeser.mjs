// Findet Startwerte (seeds), deren Spider-Verteilung lösbar ist (Standard: 2 Farben, wie die tägliche Partie).
// Mischen, Geben und Farben MÜSSEN exakt wie im Spiel sein (zufallZahlen, mischenMit, geben, farbe in spider/index.html).
// Aufruf: node examples/spider-loeser.mjs [Anzahl] [Farben]
const ANZAHL = Number(process.argv[2] || 400);
const FARBEN = Number(process.argv[3] || 2);
const LIMIT = Number(process.env.LIMIT || 60000);

function zufallZahlen(seed) {           // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}
function mischenMit(seed) {
  const z = zufallZahlen(seed);
  const d = Array.from({ length: 104 }, (_, i) => i);
  for (let i = d.length - 1; i > 0; i--) { const j = z() % (i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}
const rang = (id) => (id % 13) + 1;
const farbe = (id) => (FARBEN === 1 ? 0 : FARBEN === 2 ? Math.floor(id / 13) % 2 : Math.floor(id / 13) % 4);

export function loesbar(start) {
  const d = start.slice();
  const tab = Array.from({ length: 10 }, () => []);
  for (let k = 0; k < 54; k++) tab[k % 10].push(d.pop());
  const zu = tab.map((s) => s.length - 1);              // Anzahl verdeckter Karten
  const stock = d;                                     // das Spiel gibt mit pop() vom Ende
  let fertig = 0, knoten = 0;
  const gesehen = new Set();

  const laufStart = (t) => {                           // Beginn der gleichfarbigen Folge oben auf der Spalte
    const s = tab[t];
    let k = s.length - 1;
    while (k > zu[t] && farbe(s[k - 1]) === farbe(s[k]) && rang(s[k - 1]) === rang(s[k]) + 1) k--;
    return k;
  };
  // Nach einem Zug: volle Folge K–A entfernen, oberste Karte aufdecken. Gibt Rückgängig-Infos zurück.
  function aufraeumen(t) {
    const s = tab[t], info = { weg: null, auf: false, auf2: false };
    if (s.length && zu[t] === s.length) { zu[t]--; info.auf = true; }
    if (s.length >= 13 && rang(s[s.length - 1]) === 1) {
      const k = s.length - 13;
      if (k >= zu[t] && laufStart(t) <= k && rang(s[k]) === 13) {
        info.weg = s.splice(k); fertig++;
        if (s.length && zu[t] === s.length) { zu[t]--; info.auf2 = true; }
      }
    }
    return info;
  }
  function zurueck(t, info) {
    if (info.weg) { if (info.auf2) zu[t]++; tab[t].push(...info.weg); fertig--; }
    if (info.auf) zu[t]++;
  }
  const schluessel = () => stock.length + "|" + tab.map((s, i) => zu[i] + ":" + s.join(".")).join("/");

  function suche() {
    if (fertig === 8) return true;
    if (++knoten > LIMIT) return false;
    const key = schluessel();
    if (gesehen.has(key)) return false;
    gesehen.add(key);

    const zuege = [];
    let leer = -1;
    for (let z = 0; z < 10; z++) if (!tab[z].length) { leer = z; break; }
    for (let t = 0; t < 10; t++) {
      const s = tab[t]; if (!s.length) continue;
      const ls = laufStart(t);
      for (let k = ls; k < s.length; k++) {
        const id = s[k];
        const drunter = k > 0 ? s[k - 1] : -1;
        const liegtGut = drunter >= 0 && k > zu[t] && rang(drunter) === rang(id) + 1;
        for (let z = 0; z < 10; z++) {
          if (z === t || !tab[z].length) continue;
          const o = tab[z][tab[z].length - 1];
          if (rang(o) !== rang(id) + 1) continue;
          const gleich = farbe(o) === farbe(id);
          if (k > ls && !gleich) continue;                            // Teilfolge nur auf gleiche Farbe
          if (liegtGut && (!gleich || farbe(drunter) === farbe(id))) continue;
          let wert = gleich ? 3 : 1;
          if (k === zu[t] && k > 0) wert += 4;                        // deckt eine Karte auf
          if (k === 0) wert += 2;                                     // macht eine Spalte frei
          zuege.push({ t, k, z, wert });
        }
        if (leer >= 0 && k > 0 && (!liegtGut || farbe(drunter) !== farbe(id))) zuege.push({ t, k, z: leer, wert: k === zu[t] ? 2 : k === ls ? 0 : -1 });
      }
    }
    zuege.sort((a, b) => b.wert - a.wert);
    for (const m of zuege) {
      const teil = tab[m.t].splice(m.k);
      tab[m.z].push(...teil);
      const a = aufraeumen(m.t), b = aufraeumen(m.z);
      if (suche()) return true;
      zurueck(m.z, b); zurueck(m.t, a);
      tab[m.z].splice(tab[m.z].length - teil.length);
      tab[m.t].push(...teil);
    }
    if (stock.length && leer < 0) {
      const infos = [];
      for (let t = 0; t < 10; t++) { tab[t].push(stock.pop()); infos.push(aufraeumen(t)); }
      if (suche()) return true;
      for (let t = 9; t >= 0; t--) { zurueck(t, infos[t]); stock.push(tab[t].pop()); }
    }
    return false;
  }
  return suche();
}

if (process.argv[1] && process.argv[1].endsWith("spider-loeser.mjs")) {
  const gefunden = [];
  let versucht = 0;
  const t0 = Date.now();
  for (let seed = 1; gefunden.length < ANZAHL; seed++) {
    versucht++;
    let ok = false;
    try { ok = loesbar(mischenMit(seed)); } catch (e) { if (!(e instanceof RangeError)) throw e; }   // Suche zu tief: zählt als nicht geprüft
    if (ok) gefunden.push(seed);
    if (versucht % 50 === 0) console.error(`… ${versucht} versucht, ${gefunden.length} lösbar, ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  console.error(`versucht ${versucht}, lösbar ${gefunden.length}`);
  console.log(JSON.stringify(gefunden));
}
