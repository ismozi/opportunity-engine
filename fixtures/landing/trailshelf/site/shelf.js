// Folders in the sketch open and close, like the library would.
document.querySelectorAll("#tree .folder").forEach(function (button) {
  button.setAttribute("aria-expanded", button.parentElement.classList.contains("open") ? "true" : "false");
  button.addEventListener("click", function () {
    var open = button.parentElement.classList.toggle("open");
    button.setAttribute("aria-expanded", open ? "true" : "false");
  });
});
