// The sketch: swap the example page's language; the layout and the glossary terms stay where they are.
(function () {
  var T = {
    en: { h: "Round structure", p: "At the start of each <round>, <ready> all <exhausted> ships. Then the first player draws two cards.", c: "If a ship is <exhausted> twice in one <round>, it sinks.", g: ["round", "ready", "exhausted"] },
    fr: { h: "Déroulement d'une manche", p: "Au début de chaque <manche>, <préparez> tous les navires <épuisés>. Puis le premier joueur pioche deux cartes.", c: "Si un navire est <épuisé> deux fois dans la même <manche>, il coule.", g: ["manche", "préparer", "épuisé"] },
    de: { h: "Ablauf einer Runde", p: "Zu Beginn jeder <Runde> machst du alle <erschöpften> Schiffe <bereit>. Dann zieht der Startspieler zwei Karten.", c: "Wird ein Schiff in einer <Runde> zweimal <erschöpft>, sinkt es.", g: ["Runde", "bereit", "erschöpft"] },
  };
  function fill(el, text) {
    el.textContent = "";
    text.split(/(<[^>]+>)/).forEach(function (part) {
      if (!part) return;
      if (part.charAt(0) === "<") {
        var b = document.createElement("b");
        b.textContent = part.slice(1, -1);
        el.appendChild(b);
      } else el.appendChild(document.createTextNode(part));
    });
  }
  var tabs = document.querySelectorAll(".tab");
  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      var t = T[tab.getAttribute("data-lang")];
      document.getElementById("sk-h").textContent = t.h;
      fill(document.getElementById("sk-p"), t.p);
      fill(document.getElementById("sk-c"), t.c);
      document.querySelectorAll("#sk-g td").forEach(function (td, i) { td.textContent = t.g[i]; });
      tabs.forEach(function (o) { var on = o === tab; o.classList.toggle("on", on); o.setAttribute("aria-pressed", on ? "true" : "false"); });
    });
  });
})();
