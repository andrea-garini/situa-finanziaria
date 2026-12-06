"use strict";
// Icone a tratto disegnate in SVG (nessun file esterno) e abbinamento con categorie e conti.

(function (root) {
  const PATHS = {
    chart: "M4 20V11M10 20V4M16 20v-7M21 20H3",
    upload: "M12 16V4M7 9l5-5 5 5M4 16v3a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-3",
    wallet: "M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5v10A2.5 2.5 0 0 0 6.500 20H20V8H6.5A2.5 2.5 0 0 1 4 7.5ZM16 14h.01",
    list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
    bell: "M6 9a6 6 0 0 1 12 0c0 6 2 7 2 8H4c0-1 2-2 2-8ZM10 20a2 2 0 0 0 4 0",
    exit: "M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9",
    back: "M15 5l-7 7 7 7",
    next: "M9 5l7 7-7 7",
    home: "M4 11l8-7 8 7M6 9.5V20h12V9.5",
    cart: "M3 4h2l2.4 11h10.2L20 7H6M9 20h.01M17 20h.01",
    food: "M7 3v7M4.5 3v4a2.5 2.5 0 0 0 5 0V3M7 10v11M17 21V3c-2.5 1-3.5 4-3.500 8H17",
    car: "M5 16V11l2-5h10l2 5v5ZM5 11h14M7.5 16v3M16.500 16v3M8 13.500h.01M16 13.500h.01",
    bag: "M5 8h14l-1 12H6ZM9 8V7a3 3 0 0 1 6 0v1",
    heart: "M12 20S4 15 4 9.500A4 4 0 0 1 12 7a4 4 0 0 1 8 2.500C20 15 12 20 12 20Z",
    repeat: "M5 10V9a3 3 0 0 1 3-3h11M16 3l3 3-3 3M19 14v1a3 3 0 0 1-3 3H5M8 21l-3-3 3-3",
    smoke: "M3 16h13v4H3ZM19 16v4M22 16v4M18 12c0-3-4-2-4-5",
    cash: "M3 7h18v10H3ZM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM6 10v.01M18 14v.01",
    bank: "M3 10l9-6 9 6ZM5 10v8M10 10v8M14 10v8M19 10v8M3 21h18",
    swap: "M4 8h14M15 5l3 3-3 3M20 16H6M9 13l-3 3 3 3",
    growth: "M4 17l5-5 4 4 7-8M15 8h5v5",
    people: "M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM3 20c0-4 3-6 6-6s6 2 6 6M16 11a3 3 0 0 0 0-6M18 14c2 1 3 3 3 6",
    refund: "M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6",
    work: "M4 8h16v12H4ZM9 8V5h6v3M4 13h16",
    tag: "M4 4h7l9 9-7 7-9-9ZM8.500 8.500h.01",
    percent: "M18 6L6 18M7.500 9a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM16.500 18a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3Z",
    plus: "M12 5v14M5 12h14",
    incoming: "M12 5v14M6 13l6 6 6-6",
    outgoing: "M12 19V5M6 11l6-6 6 6",
    filter: "M4 6h16M7 12h10M10 18h4",
    dots: "M6 12h.01M12 12h.01M18 12h.01",
    question: "M9 9a3 3 0 1 1 4.500 2.600c-1 .600-1.500 1.200-1.500 2.400M12 18h.01",
  };

  // categoria -> [icona, tinta]
  const CATEGORY = {
    "Spese Casa / Bollette": ["home", 1], "Spesa Alimentare": ["cart", 2], "Ristoranti / Bar": ["food", 3],
    "Viaggi / Trasporti": ["car", 4], "Shopping": ["bag", 5], "Salute / Palestra": ["heart", 6],
    "Abbonamenti": ["repeat", 7], "Tabacchi": ["smoke", 8], "Contanti": ["cash", 3], "Commissioni bancarie": ["bank", 8],
    "Investimenti / Trasferimento": ["growth", 1], "Trasferimento": ["swap", 8], "Famiglia": ["people", 5],
    "Rimborso": ["refund", 6], "Stipendio": ["work", 3], "Vendite": ["tag", 4], "Interessi": ["percent", 6], "Altro": ["dots", 8],
    "Non assegnato": ["refund", 8],
  };

  function icon(name, className = "icon") {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", class: className, "aria-hidden": "true" })) svg.setAttribute(k, v);
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", PATHS[name] ?? PATHS.dots);
    svg.append(path);
    return svg;
  }

  const look = (category) => CATEGORY[category] ?? ["question", 4];

  function avatar(name, tint) {
    const span = document.createElement("span");
    span.className = `avatar tint${tint}`;
    span.append(icon(name));
    return span;
  }

  const forCategory = (category) => avatar(...look(category));

  // Mette le icone negli elementi della pagina che hanno data-icon.
  function fill(scope) {
    for (const node of scope.querySelectorAll("[data-icon]")) node.prepend(icon(node.dataset.icon));
  }

  const api = { PATHS, CATEGORY, look, icon, avatar, forCategory, fill };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Icons = api;
})(typeof window !== "undefined" ? window : globalThis);
