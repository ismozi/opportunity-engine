// The sketch: move every chord of the example chart by a number of semitones (an illustration, nothing is sent).
(function () {
  var SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  var FLAT = { Db: 1, Eb: 3, Gb: 6, Ab: 8, Bb: 10 };
  var NAMES = { 0: "G", "-3": "E", "-5": "D", 2: "A" };
  function note(n, by) {
    var i = SHARP.indexOf(n);
    if (i < 0) i = FLAT[n];
    return SHARP[(((i + by) % 12) + 12) % 12];
  }
  function move(chord, by) {
    return chord.replace(/([A-G][#b]?)/g, function (n) { return note(n, by); });
  }
  var buttons = document.querySelectorAll(".keys .key");
  buttons.forEach(function (button) {
    button.addEventListener("click", function () {
      var by = Number(button.getAttribute("data-key"));
      document.querySelectorAll("#bars [data-chord]").forEach(function (b) { b.textContent = move(b.getAttribute("data-chord"), by); });
      document.getElementById("key-name").textContent = NAMES[by];
      buttons.forEach(function (o) { var on = o === button; o.classList.toggle("on", on); o.setAttribute("aria-pressed", on ? "true" : "false"); });
    });
  });
})();
