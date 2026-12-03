/*
 * Selecteur de roles et de salons du dashboard Nocturne.
 * Remplace visuellement les <select> dont toutes les options commencent par "@" (roles) ou "#" (salons) :
 * puces avec pastille de couleur, recherche, clavier. Le <select> reste dans le formulaire (cache) et
 * porte toujours les valeurs envoyees : la validation cote serveur ne change pas.
 * Un <input type="hidden" data-mode-for="ID_DU_SELECT"> ajoute le bouton avec / sans (include / exclude).
 */
(function () {
  "use strict";
  var ROLE_COLORS = window.NOCTURNE_ROLE_COLORS || {};

  function kindOf(select) {
    var opts = Array.prototype.filter.call(select.options, function (o) { return o.value; });
    if (!opts.length) return null;
    var roles = 0, channels = 0;
    opts.forEach(function (o) { var t = o.text.trim(); if (t[0] === "@") roles++; else if (t[0] === "#") channels++; });
    if (roles === opts.length) return "role";
    if (channels === opts.length) return "channel";
    return null;
  }

  function label(option) {
    return option.text.trim().replace(/^[@#]/, "").replace(/\s*\(au-dessus de Nocturne\)$/, "");
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function marker(kind, value) {
    if (kind === "channel") return el("span", "pk-hash", "#");
    var dot = el("span", "pk-dot");
    var color = ROLE_COLORS[value];
    dot.style.background = color ? "#" + Number(color).toString(16).padStart(6, "0") : "#8b929c";
    return dot;
  }

  function enhance(select) {
    var kind = kindOf(select);
    if (!kind || select.dataset.picker === "done") return;
    select.dataset.picker = "done";
    var multiple = select.multiple;
    var emptyOption = Array.prototype.find.call(select.options, function (o) { return !o.value; });
    var modeInput = select.id ? document.querySelector('input[data-mode-for="' + select.id + '"]') : null;

    var wrap = el("div", "picker" + (multiple ? " multi" : " single"));
    var box = el("div", "pk-box");
    box.tabIndex = 0;
    box.setAttribute("role", "combobox");
    box.setAttribute("aria-haspopup", "listbox");
    box.setAttribute("aria-expanded", "false");
    var chips = el("div", "pk-chips");
    box.appendChild(chips);
    if (modeInput) {
      var swap = el("button", "pk-swap");
      swap.type = "button";
      swap.title = "Inverser : avec / sans";
      swap.innerHTML = '<svg class="i"><use href="#i-arrows"/></svg>';
      swap.addEventListener("click", function (e) {
        e.stopPropagation();
        modeInput.value = modeInput.value === "include" ? "exclude" : "include";
        syncMode();
      });
      box.appendChild(swap);
    }
    var drop = el("div", "pk-drop");
    drop.hidden = true;
    var search = el("input", "pk-search");
    search.type = "search";
    search.placeholder = kind === "role" ? "Rechercher un rôle…" : "Rechercher un salon…";
    search.setAttribute("aria-label", search.placeholder);
    var list = el("ul", "pk-list");
    list.setAttribute("role", "listbox");
    drop.appendChild(search);
    drop.appendChild(list);
    wrap.appendChild(box);
    wrap.appendChild(drop);
    select.parentNode.insertBefore(wrap, select);
    select.classList.add("pk-native");
    var lbl = select.id ? document.querySelector('label[for="' + select.id + '"]') : null;
    if (lbl) lbl.addEventListener("click", function (e) { e.preventDefault(); open(); });

    var active = -1;

    function selected() {
      return Array.prototype.filter.call(select.options, function (o) { return o.value && o.selected; });
    }

    function changed() {
      select.dispatchEvent(new Event("change", { bubbles: true }));
      renderChips();
      renderList();
    }

    function renderChips() {
      chips.textContent = "";
      var current = selected();
      current.forEach(function (o) {
        var chip = el("span", "pk-chip");
        chip.appendChild(marker(kind, o.value));
        chip.appendChild(el("span", "pk-name", label(o)));
        if (multiple || emptyOption) {
          var x = el("button", "pk-x", "×");
          x.type = "button";
          x.title = "Retirer";
          x.addEventListener("click", function (e) {
            e.stopPropagation();
            if (multiple) o.selected = false;
            else select.value = "";
            changed();
          });
          chip.appendChild(x);
        }
        chips.appendChild(chip);
      });
      if (!current.length) chips.appendChild(el("span", "pk-placeholder", emptyOption ? emptyOption.text.trim() : multiple ? "Aucun" : "Choisir"));
      if (multiple) {
        var add = el("span", "pk-add", "+");
        add.title = "Ajouter";
        chips.appendChild(add);
      }
    }

    function candidates() {
      var q = search.value.trim().toLowerCase();
      return Array.prototype.filter.call(select.options, function (o) {
        if (!o.value) return false;
        if (multiple && o.selected) return false;
        return !q || label(o).toLowerCase().indexOf(q) !== -1;
      });
    }

    function renderList() {
      list.textContent = "";
      var items = candidates();
      if (active >= items.length) active = items.length - 1;
      items.forEach(function (o, i) {
        var li = el("li", "pk-item" + (o.disabled ? " disabled" : "") + (i === active ? " active" : "") + (!multiple && o.selected ? " current" : ""));
        li.setAttribute("role", "option");
        li.appendChild(marker(kind, o.value));
        li.appendChild(el("span", "pk-name", label(o)));
        if (o.disabled) li.appendChild(el("span", "pk-note", "au-dessus de Nocturne"));
        li.addEventListener("mousedown", function (e) { e.preventDefault(); pick(o); });
        list.appendChild(li);
      });
      if (!items.length) list.appendChild(el("li", "pk-empty", "Aucun résultat"));
    }

    function pick(o) {
      if (!o || o.disabled) return;
      if (multiple) {
        o.selected = true;
        search.value = "";
        changed();
        search.focus();
      } else {
        select.value = o.value;
        changed();
        close();
        box.focus();
      }
    }

    function open() {
      if (!drop.hidden) return;
      drop.hidden = false;
      wrap.classList.add("open");
      box.setAttribute("aria-expanded", "true");
      active = -1;
      renderList();
      search.focus();
    }

    function close() {
      drop.hidden = true;
      wrap.classList.remove("open");
      box.setAttribute("aria-expanded", "false");
      search.value = "";
    }

    function syncMode() {
      if (!modeInput) return;
      var include = modeInput.value === "include";
      wrap.classList.toggle("mode-include", include);
      document.querySelectorAll('[data-mode-label="' + select.id + '"]').forEach(function (l) {
        l.querySelectorAll("[data-mode]").forEach(function (s) { s.classList.toggle("on", s.dataset.mode === modeInput.value); });
      });
    }

    box.addEventListener("click", function () { if (drop.hidden) open(); else close(); });
    box.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") { e.preventDefault(); open(); }
    });
    search.addEventListener("input", function () { active = candidates().length ? 0 : -1; renderList(); });
    search.addEventListener("keydown", function (e) {
      var items = candidates();
      if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(items.length - 1, active + 1); renderList(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(0, active - 1); renderList(); }
      else if (e.key === "Enter") { e.preventDefault(); pick(items[active < 0 ? 0 : active]); }
      else if (e.key === "Escape") { e.preventDefault(); close(); box.focus(); }
      else if (e.key === "Backspace" && !search.value && multiple) {
        var current = selected();
        if (current.length) { current[current.length - 1].selected = false; changed(); }
      }
    });
    document.addEventListener("mousedown", function (e) { if (!wrap.contains(e.target)) close(); });

    renderChips();
    syncMode();
  }

  function init() {
    document.querySelectorAll("form select").forEach(enhance);
  }
  // Pour les lignes ajoutees apres le chargement (ex : panneaux de roles).
  window.NocturnePicker = { enhance: enhance };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
